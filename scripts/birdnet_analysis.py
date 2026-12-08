import logging
import os
import os.path
import re
import signal
import sys
import threading
import time
from queue import Queue, Full, Empty
from subprocess import CalledProcessError

import inotify.adapters
from inotify.constants import IN_CLOSE_WRITE

from utils.analysis import load_global_model, run_analysis
from utils.helpers import get_settings, get_wav_files, network_available, clock_synchronized, ANALYZING_NOW
from utils.classes import ParseFileName
from utils.reporting import extract_detection, summary, write_to_file, write_to_db, apprise, heartbeat, \
    update_json_file, birdweather_payload, bird_weather_payload_send, spool_birdweather, flush_birdweather_spool

# How many recordings' worth of notifications/uploads may wait for the network thread
NETWORK_QUEUE_SIZE = 100
# How often (seconds) the network thread retries queued BirdWeather uploads when idle
SPOOL_RETRY_INTERVAL = 300

shutdown = False

log = logging.getLogger(__name__)


def sig_handler(sig_num, curr_stack_frame):
    global shutdown
    log.info('Caught shutdown signal %d', sig_num)
    shutdown = True


def check_clock():
    synced = clock_synchronized()
    has_rtc = os.path.exists('/dev/rtc0')
    if synced is False:
        log.warning('System clock is not synchronised with NTP%s. Detection dates and times depend on it; '
                    'check them if the station has been without network after a power cut.',
                    '' if has_rtc else ' and no RTC was found')


def main():
    load_global_model()
    conf = get_settings()
    check_clock()
    i = inotify.adapters.Inotify()
    i.add_watch(os.path.join(conf['RECS_DIR'], 'StreamData'), mask=IN_CLOSE_WRITE)

    backlog = get_wav_files()

    network_queue = Queue(maxsize=NETWORK_QUEUE_SIZE)
    network_thread = threading.Thread(target=handle_network_queue, args=(network_queue, ))
    network_thread.start()

    report_queue = Queue()
    thread = threading.Thread(target=handle_reporting_queue, args=(report_queue, network_queue))
    thread.start()

    log.info('backlog is %d', len(backlog))
    for file_name in backlog:
        process_file(file_name, report_queue)
        if shutdown:
            break
    log.info('backlog done')

    empty_count = 0
    for event in i.event_gen():
        if shutdown:
            break

        if event is None:
            if empty_count > (conf.getint('RECORDING_LENGTH') * 2 + 30):
                log.error('no more notifications: restarting...')
                break
            empty_count += 1
            continue

        (_, type_names, path, file_name) = event
        if re.search('.wav$', file_name) is None:
            continue
        log.debug("PATH=[%s] FILENAME=[%s] EVENT_TYPES=%s", path, file_name, type_names)

        file_path = os.path.join(path, file_name)
        if file_path in backlog:
            # if we're very lucky, the first event could be for the file in the backlog that finished
            # while running get_wav_files()
            backlog = []
            continue

        process_file(file_path, report_queue)
        empty_count = 0

    # we're all done
    report_queue.put(None)
    thread.join()
    report_queue.join()
    network_queue.put(None)
    network_thread.join()


last_file_date = None


def check_clock_jump(file):
    global last_file_date
    if last_file_date is not None and file.file_date < last_file_date:
        log.warning('Recording %s is older than the previous one (%s): the system clock went backwards. '
                    'Detections from this point may have wrong dates.', os.path.basename(file.file_name), last_file_date)
    last_file_date = file.file_date


def process_file(file_name, report_queue):
    try:
        if os.path.getsize(file_name) == 0:
            os.remove(file_name)
            return
        log.info('Analyzing %s', file_name)
        with open(ANALYZING_NOW, 'w') as analyzing:
            analyzing.write(file_name)
        file = ParseFileName(file_name)
        check_clock_jump(file)
        detections = run_analysis(file)
        # we join() to make sure te reporting queue does not get behind
        if not report_queue.empty():
            log.warning('reporting queue not yet empty')
        report_queue.join()
        report_queue.put((file, detections))
    except BaseException as e:
        stderr = e.stderr.decode('utf-8') if isinstance(e, CalledProcessError) else ""
        log.exception(f'Unexpected error: {stderr}', exc_info=e)


def handle_reporting_queue(queue, network_queue):
    while True:
        msg = queue.get()
        # check for signal that we are done
        if msg is None:
            break

        file, detections = msg
        try:
            update_json_file(file, detections)
            for detection in detections:
                detection.file_name_extr = extract_detection(file, detection)
                log.info('%s;%s', summary(file, detection), os.path.basename(detection.file_name_extr))
                write_to_file(file, detection)
                write_to_db(file, detection)
            # everything that needs the network runs in its own thread, so a slow or missing
            # connection never holds up analysis; the BirdWeather audio is taken now so the
            # recording can be deleted straight away
            bw_payload = birdweather_payload(file, detections)
            try:
                network_queue.put_nowait((file, detections, bw_payload))
            except Full:
                log.warning('Network queue full: skipping notifications for %s', os.path.basename(file.file_name))
                if bw_payload is not None:
                    spool_birdweather(bw_payload)
            os.remove(file.file_name)
        except BaseException as e:
            stderr = e.stderr.decode('utf-8') if isinstance(e, CalledProcessError) else ""
            log.exception(f'Unexpected error: {stderr}', exc_info=e)

        queue.task_done()

    # mark the 'None' signal as processed
    queue.task_done()
    log.info('handle_reporting_queue done')


def handle_network_queue(queue):
    next_retry = 0
    while True:
        try:
            msg = queue.get(timeout=60)
        except Empty:
            msg = False
        if msg is None:
            break

        try:
            online = network_available()
            if msg:
                file, detections, bw_payload = msg
                if online:
                    apprise(file, detections)
                    heartbeat()
                else:
                    log.debug('No network: skipping notifications for %s', os.path.basename(file.file_name))
                bird_weather_payload_send(bw_payload)
            if online and time.monotonic() >= next_retry:
                next_retry = time.monotonic() + SPOOL_RETRY_INTERVAL
                flush_birdweather_spool()
        except BaseException as e:
            log.exception('Unexpected error in network thread', exc_info=e)
        finally:
            if msg:
                queue.task_done()

    queue.task_done()
    log.info('handle_network_queue done')


def setup_logging():
    logger = logging.getLogger()
    formatter = logging.Formatter("[%(name)s][%(levelname)s] %(message)s")
    handler = logging.StreamHandler(stream=sys.stdout)
    handler.setFormatter(formatter)
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    global log
    log = logging.getLogger('birdnet_analysis')


if __name__ == '__main__':
    signal.signal(signal.SIGINT, sig_handler)
    signal.signal(signal.SIGTERM, sig_handler)

    setup_logging()

    main()
