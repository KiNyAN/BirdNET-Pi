"""Writes the species BirdNET expects at this location at some point during the year.

Used by the dashboard's achievements list (/api/v1/achievements). The result is cached in
scripts/possible_species.json, so this only runs again when the configuration changes.
Neither the output nor the log messages contain the station's coordinates.
"""
import json
import os

from utils.helpers import BASE_PATH, get_language, get_model_labels, get_settings
from utils.models import get_year_round_species

CACHE_PATH = os.path.join(BASE_PATH, 'scripts/possible_species.json')
# The location models are made for this model's labels, whichever model analyses the audio.
LABELS_MODEL = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16'


def possible_species():
    conf = get_settings()
    names = get_language()
    species = get_year_round_species(conf.getfloat('LATITUDE'), conf.getfloat('LONGITUDE'), get_model_labels(LABELS_MODEL))
    return [
        {'scientific_name': sci_name, 'common_name': names.get(sci_name, sci_name), 'probability': round(probability, 4)}
        for sci_name, probability in species
    ]


def main():
    tmp_path = f'{CACHE_PATH}.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as f:
        json.dump(possible_species(), f, ensure_ascii=False)
    os.replace(tmp_path, CACHE_PATH)


if __name__ == '__main__':
    main()
