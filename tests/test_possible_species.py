import unittest
from unittest.mock import patch

from scripts.utils.helpers import get_model_labels
from scripts.utils.models import MDataModel1, get_year_round_species
from tests.helpers import Settings

LABELS_MODEL = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16'


class TestYearRoundSpecies(unittest.TestCase):

    @patch('scripts.utils.helpers._load_settings')
    def test_covers_every_week(self, mock_load_settings):
        settings = Settings.with_defaults()
        settings['SF_THRESH'] = 0.03
        mock_load_settings.return_value = settings
        labels = get_model_labels(LABELS_MODEL)

        species = get_year_round_species(50, 5, labels)
        probabilities = dict(species)

        # resident, summer visitor and winter visitor
        for sci_name in ['Parus major', 'Apus apus', 'Fringilla montifringilla']:
            self.assertIn(sci_name, probabilities)
        self.assertNotIn('Cyanocitta cristata', probabilities)

        # sorted, unique and never below what a single week gives
        self.assertEqual([p for _, p in species], sorted(probabilities.values(), reverse=True))
        self.assertEqual(len(species), len(probabilities))
        self.assertGreaterEqual(min(probabilities.values()), 0.03)
        model = MDataModel1(0.03)
        model.set_meta_data(50, 5, 20)
        week = model.get_species_list_details(labels)
        self.assertLess(len(week), len(species))
        for probability, label in week:
            self.assertGreaterEqual(probabilities[label], probability)


if __name__ == '__main__':
    unittest.main()
