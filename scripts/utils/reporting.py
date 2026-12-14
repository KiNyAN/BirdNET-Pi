import glob
import json
import logging
import os
import sqlite3
import subprocess
import tempfile
import io
import soundfile
from time import sleep

import requests
from PIL import Image, ImageDraw, ImageFont

from .helpers import get_settings, get_font, network_available, DB_PATH
from .classes import Detection, ParseFileName
from .notifications import sendAppriseNotifications

log = logging.getLogger(__name__)


def extract(in_file, out_file, start, stop):
    result = subprocess.run(['sox', '-V1', f'{in_file}', f'{out_file}', 'trim', f'={start}', f'={stop}'],
                            check=True, capture_output=True)
    ret = result.stdout.decode('utf-8')
    err = result.stderr.decode('utf-8')
    if err:
        raise RuntimeError(f'{ret}:\n {err}')
    return ret


def extract_safe(in_file, out_file, start, stop):
    conf = get_settings()
    # This section sets the SPACER that will be used to pad the audio clip with
    # context. If EXTRACTION_LENGTH is 10, for instance, 3 seconds are removed
    # from that value and divided by 2, so that the 3 seconds of the call are
    # within 3.5 seconds of audio context before and after.
    try:
        ex_len = conf.getint('EXTRACTION_LENGTH')
    except ValueError:
        ex_len = 6
    spacer = (ex_len - 3) / 2
    safe_start = max(0, start - spacer)
    safe_stop = min(conf.getint('RECORDING_LENGTH'), stop + spacer)

    extract(in_file, out_file, safe_start, safe_stop)


def spectrogram(in_file, title, comment, raw=0):
    fd, tmp_file = tempfile.mkstemp(suffix='.png')
    os.close(fd)
    args = ['sox', '-V1', f'{in_file}', '-n', 'remix', '1', 'rate', '24k', 'spectrogram',
            '-t', '', '-c', '', '-o', tmp_file]
    args += ['-r'] if int(raw) else []

    result = subprocess.run(args, check=True, capture_output=True)
    ret = result.stdout.decode('utf-8')
    err = result.stderr.decode('utf-8')
    if err:
        raise RuntimeError(f'{ret}:\n {err}')
    img = Image.open(tmp_file)
    height = img.size[1]
    width = img.size[0]
    draw = ImageDraw.Draw(img)
    title_font = ImageFont.truetype(get_font()['path'], 13)
    _, _, w, _ = draw.textbbox((0, 0), title, font=title_font)
    draw.text(((width-w)/2, 6), title, fill="white", font=title_font)

    comment_font = ImageFont.truetype(get_font()['path'], 11)
    _, _, _, h = draw.textbbox((0, 0), comment, font=comment_font)
    draw.text((1, height - (h + 1)), comment, fill="white", font=comment_font)
    img.save(f'{in_file}.png')
    os.remove(tmp_file)


def extract_detection(file: ParseFileName, detection: Detection):
    conf = get_settings()
    new_file_name = f'{detection.common_name_safe}-{detection.confidence_pct}-{detection.date}-birdnet-{file.RTSP_id}{detection.time}.{conf["AUDIOFMT"]}'
    new_dir = os.path.join(conf['EXTRACTED'], 'By_Date', f'{detection.date}', f'{detection.common_name_safe}')
    new_file = os.path.join(new_dir, new_file_name)
    if os.path.isfile(new_file):
        log.warning('Extraction exists. Moving on: %s', new_file)
    else:
        os.makedirs(new_dir, exist_ok=True)
        extract_safe(file.file_name, new_file, detection.start, detection.stop)
        spectrogram(new_file, detection.common_name, new_file.replace(os.path.expanduser('~/'), ''), conf['RAW_SPECTROGRAM'])
    return new_file


def write_to_db(file: ParseFileName, detection: Detection):
    conf = get_settings()
    # Connect to SQLite Database
    for attempt_number in range(3):
        try:
            con = sqlite3.connect(DB_PATH)
            cur = con.cursor()
            cur.execute("INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (detection.date, detection.time, detection.scientific_name, detection.common_name, detection.confidence,
                         conf['LATITUDE'], conf['LONGITUDE'], conf['CONFIDENCE'], str(detection.week), conf['SENSITIVITY'],
                         conf['OVERLAP'], os.path.basename(detection.file_name_extr)))
            # (Date, Time, Sci_Name, Com_Name, str(score),
            # Lat, Lon, Cutoff, Week, Sens,
            # Overlap, File_Name))

            con.commit()
            con.close()
            break
        except BaseException as e:
            log.warning("Database busy: %s", e)
            sleep(2)


def summary(file: ParseFileName, detection: Detection):
    # Date;Time;Sci_Name;Com_Name;Confidence;Lat;Lon;Cutoff;Week;Sens;Overlap
    # 2023-03-03;12:48:01;Phleocryptes melanops;Wren-like Rushbird;0.76950216;-1;-1;0.7;9;1.25;0.0
    conf = get_settings()
    s = (f'{detection.date};{detection.time};{detection.scientific_name};{detection.common_name};'
         f'{detection.confidence};'
         f'{conf["LATITUDE"]};{conf["LONGITUDE"]};{conf["CONFIDENCE"]};{detection.week};{conf["SENSITIVITY"]};'
         f'{conf["OVERLAP"]}')
    return s


def write_to_file(file: ParseFileName, detection: Detection):
    with open(os.path.expanduser('~/BirdNET-Pi/BirdDB.txt'), 'a') as rfile:
        rfile.write(f'{summary(file, detection)}\n')


def update_json_file(file: ParseFileName, detections: [Detection]):
    if file.RTSP_id is None:
        mask = f'{os.path.dirname(file.file_name)}/*.json'
    else:
        mask = f'{os.path.dirname(file.file_name)}/*{file.RTSP_id}*.json'
    for f in glob.glob(mask):
        log.debug(f'deleting {f}')
        os.remove(f)
    write_to_json_file(file, detections)


def write_to_json_file(file: ParseFileName, detections: [Detection]):
    conf = get_settings()
    json_file = f'{file.file_name}.json'
    log.debug(f'WRITING RESULTS TO {json_file}')
    dets = {'file_name': os.path.basename(json_file), 'timestamp': file.iso8601, 'delay': conf['RECORDING_LENGTH'],
            'detections': [{"start": det.start, "common_name": det.common_name, "confidence": det.confidence} for det in
                           detections]}
    with open(json_file, 'w') as rfile:
        rfile.write(json.dumps(dets))
    log.debug(f'DONE! WROTE {len(detections)} RESULTS.')


def apprise(file: ParseFileName, detections: [Detection]):
    species_apprised_this_run = []
    conf = get_settings()

    for detection in detections:
        # Apprise of detection if not already alerted this run.
        if detection.species not in species_apprised_this_run:
            try:
                sendAppriseNotifications(detection.scientific_name, detection.common_name, str(detection.confidence), str(detection.confidence_pct),
                                         os.path.basename(detection.file_name_extr), detection.date, detection.time, str(detection.week),
                                         conf['LATITUDE'], conf['LONGITUDE'], conf['CONFIDENCE'], conf['SENSITIVITY'], conf['OVERLAP'])

            except BaseException as e:
                log.exception('Error during Apprise:', exc_info=e)

            species_apprised_this_run.append(detection.species)


BIRDWEATHER_API = 'https://app.birdweather.com/api/v1/stations'


def get_birdweather_spool_dir():
    conf = get_settings()
    return os.path.join(conf['RECS_DIR'], 'BirdWeatherQueue')


BIRDWEATHER_THRESHOLD_DEFAULT = 0.85


def get_birdweather_threshold():
    """Minimum confidence a detection needs to be shared with BirdWeather (separate from CONFIDENCE)."""
    conf = get_settings()
    try:
        threshold = float(conf.get('BIRDWEATHER_THRESHOLD', '') or BIRDWEATHER_THRESHOLD_DEFAULT)
    except ValueError:
        threshold = BIRDWEATHER_THRESHOLD_DEFAULT
    return min(max(threshold, 0.0), 1.0)


def birdweather_payload(file: ParseFileName, detections: [Detection]):
    """Build what BirdWeather needs from a recording, so the wav file can be deleted before uploading.

    Only detections at or above BIRDWEATHER_THRESHOLD are shared, and nothing is shared from a recording
    in which the privacy filter heard a human, because the whole recording is uploaded as soundscape.
    """
    conf = get_settings()
    if conf['BIRDWEATHER_ID'] == "" or not detections:
        return None
    if getattr(file, 'human_detected', False):
        log.info('BirdWeather: not uploading %s, a human was heard in the recording', os.path.basename(file.file_name))
        return None
    threshold = get_birdweather_threshold()
    detections = [detection for detection in detections if detection.confidence >= threshold]
    if not detections:
        log.debug('BirdWeather: no detections at or above %.2f in %s', threshold, os.path.basename(file.file_name))
        return None
    try:
        data, samplerate = soundfile.read(file.file_name)
        buf = io.BytesIO()
        soundfile.write(buf, data, samplerate, format='FLAC')
        flac_data = buf.getvalue()
    except Exception as e:
        log.error("Error during FLAC conversion: %s", e)
        return None

    algorithm = '2p4' if conf['MODEL'] == 'BirdNET_GLOBAL_6K_V2.4_Model_FP16' else 'alpha'
    dets = [{'timestamp': detection.iso8601, 'lat': conf['LATITUDE'], 'lon': conf['LONGITUDE'],
             'soundscapeStartTime': detection.start, 'soundscapeEndTime': detection.stop,
             'commonName': detection.common_name, 'scientificName': detection.scientific_name,
             'algorithm': algorithm, 'confidence': detection.confidence} for detection in detections]
    return {'timestamp': file.iso8601, 'flac': flac_data, 'detections': dets}


def post_birdweather(payload):
    """Upload one soundscape and its detections.

    Returns True when the upload is finished (sent, or refused by the server and not worth retrying),
    False when it failed for a reason that may go away, such as no network.
    """
    conf = get_settings()
    station = f'{BIRDWEATHER_API}/{conf["BIRDWEATHER_ID"]}'
    soundscape_url = f'{station}/soundscapes?timestamp={payload["timestamp"]}'
    try:
        response = requests.post(url=soundscape_url, data=payload['flac'], timeout=30,
                                 headers={'Content-Type': 'audio/flac'})
        log.info("Soundscape POST Response Status - %d", response.status_code)
    except requests.RequestException as e:
        log.error("Cannot POST soundscape: %s", e)
        return False
    if response.status_code >= 500 or response.status_code == 429:
        return False
    try:
        sdata = response.json()
    except ValueError:
        log.error("Soundscape POST returned no JSON (status %d)", response.status_code)
        # a client error will not fix itself, anything else is worth another try
        return 400 <= response.status_code < 500
    if not sdata.get('success'):
        log.error(sdata.get('message'))
        return True
    soundscape_id = sdata['soundscape']['id']

    for det in payload['detections']:
        data = dict(det, soundscapeId=soundscape_id)
        log.debug(data)
        try:
            response = requests.post(f'{station}/detections', json=data, timeout=20)
            log.info("Detection POST Response Status - %d", response.status_code)
        except requests.RequestException as e:
            # the soundscape is already uploaded, so retrying would duplicate it
            log.error("Cannot POST detection: %s", e)
    return True


def spool_birdweather(payload):
    """Keep a failed upload on disk so it can be sent when the network is back."""
    conf = get_settings()
    spool_dir = get_birdweather_spool_dir()
    try:
        max_items = int(conf.get('BIRDWEATHER_QUEUE_MAX', 500) or 500)
    except ValueError:
        max_items = 500
    try:
        os.makedirs(spool_dir, exist_ok=True)
        base = os.path.join(spool_dir, payload['timestamp'].replace(':', '-'))
        with open(f'{base}.flac', 'wb') as f:
            f.write(payload['flac'])
        meta = {'timestamp': payload['timestamp'], 'detections': payload['detections']}
        with open(f'{base}.json.tmp', 'w') as f:
            f.write(json.dumps(meta))
        os.replace(f'{base}.json.tmp', f'{base}.json')
        log.info('BirdWeather upload queued for later: %s', os.path.basename(base))
    except OSError as e:
        log.error('Cannot queue BirdWeather upload: %s', e)
        return

    queued = sorted(glob.glob(os.path.join(spool_dir, '*.json')))
    for old in queued[:max(0, len(queued) - max_items)]:
        log.warning('BirdWeather queue full, dropping %s', os.path.basename(old))
        _remove_spooled(old)


def _remove_spooled(json_file):
    for f in (json_file, json_file[:-len('.json')] + '.flac'):
        try:
            os.remove(f)
        except FileNotFoundError:
            pass


def flush_birdweather_spool(max_items=20):
    """Send queued uploads, oldest first. Stops at the first one that fails again. Returns the number sent."""
    spool_dir = get_birdweather_spool_dir()
    sent = 0
    for json_file in sorted(glob.glob(os.path.join(spool_dir, '*.json')))[:max_items]:
        flac_file = json_file[:-len('.json')] + '.flac'
        try:
            with open(json_file) as f:
                payload = json.loads(f.read())
            with open(flac_file, 'rb') as f:
                payload['flac'] = f.read()
        except (OSError, ValueError) as e:
            log.error('Dropping unreadable BirdWeather queue item %s: %s', os.path.basename(json_file), e)
            _remove_spooled(json_file)
            continue
        if not post_birdweather(payload):
            break
        _remove_spooled(json_file)
        sent += 1
    if sent:
        log.info('Sent %d queued BirdWeather uploads', sent)
    return sent


def bird_weather_payload_send(payload):
    """Send a payload now, or queue it on disk when that fails or there is no network."""
    if payload is None:
        return
    if not network_available() or not post_birdweather(payload):
        spool_birdweather(payload)


def bird_weather(file: ParseFileName, detections: [Detection]):
    bird_weather_payload_send(birdweather_payload(file, detections))


def heartbeat():
    conf = get_settings()
    if conf['HEARTBEAT_URL']:
        try:
            result = requests.get(url=conf['HEARTBEAT_URL'], timeout=10)
            log.info('Heartbeat: %s', result.text)
        except BaseException as e:
            log.error('Error during heartbeat: %s', e)
