import unittest
import math
from sai15 import primordial_seed, heterodyne_transform

class TestSAI15(unittest.TestCase):

    def test_determinism(self):
        self.assertEqual(
            primordial_seed(1700000000000),
            primordial_seed(1700000000000)
        )

    def test_seed_length(self):
        with self.assertRaises(ValueError):
            primordial_seed(0)

    def test_modulus(self):
        for i in range(64):
            t = (i * 2) / 1000
            value = int(
                math.cos(math.pi * t / 2)
                * math.exp(-t**2 / 100)
                * 10**15
            ) % 399
            self.assertTrue(0 <= value <= 398)

    def test_heterodyne(self):
        result = heterodyne_transform(100)
        self.assertAlmostEqual(
            result["modulation_ratio"], 22/144
        )
        self.assertEqual(result["beat_frequency"], 122000)

if __name__ == "__main__":
    unittest.main(verbosity=2)
