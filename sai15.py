import math
import time

def primordial_seed(epoch=None):
    if epoch is None:
        epoch = int(time.time() * 1000)

    seed = bytearray()

    for i in range(64):
        t = (epoch + i * 2) / 1000

        quantum_flux = int(
            math.cos(math.pi * t / 2)
            * math.exp(-t**2 / 100)
            * 10**15
        ) % 399

        seed.append(quantum_flux)

    return seed


def heterodyne_transform(signal, f_high=144000, f_low=22000):
    modulation_ratio = f_low / f_high
    beat_frequency = f_high - f_low

    H = signal * math.cos(2 * math.pi * beat_frequency)

    return {
        "signal": H,
        "modulation_ratio": modulation_ratio,
        "beat_frequency": beat_frequency
    }
