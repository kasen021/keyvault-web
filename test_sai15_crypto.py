import math
import hashlib
from collections import Counter
from sai15 import primordial_seed, heterodyne_transform

print("\n===== SAI-15 CRYPTOGRAPHIC TEST VECTOR =====\n")

EPOCH = 1700000000000

# 1. Seed reproducibility
seed_a = primordial_seed(EPOCH)
seed_b = primordial_seed(EPOCH)

print("[1] SEED REPRODUCIBILITY")
print("Identical:", seed_a == seed_b)
print("Length:", len(seed_a))
print("SHA256:", hashlib.sha256(seed_a).hexdigest())

# 2. Collision analysis
counts = Counter(seed_a)
collisions = len(seed_a) - len(counts)

pairs = sum(n * (n - 1) // 2 for n in counts.values())

print("\n[2] COLLISION ANALYSIS")
print("Unique values:", len(counts))
print("Repeated positions:", collisions)
print("Collision pairs:", pairs)

# 3. Shannon entropy
def shannon_entropy(data):
    counts = Counter(data)
    total = len(data)

    return -sum(
        (n / total) * math.log2(n / total)
        for n in counts.values()
    )

entropy = shannon_entropy(seed_a)

print("\n[3] SHANNON ENTROPY")
print("Entropy:", entropy, "bits/symbol")
print("Maximum:", math.log2(399), "bits/symbol")

# 4. Statistical distribution
print("\n[4] STATISTICAL DISTRIBUTION")
print("Minimum:", min(seed_a))
print("Maximum:", max(seed_a))
print("Mean:", sum(seed_a) / len(seed_a))
print("Distribution:", dict(sorted(counts.items())))

# 5. Epoch sensitivity
seed_c = primordial_seed(EPOCH + 1)

different = sum(
    a != b for a, b in zip(seed_a, seed_c)
)

print("\n[5] EPOCH SENSITIVITY")
print("Changed bytes:", different)
print("Total bytes:", len(seed_a))

# 6. Heterodyning output
result = heterodyne_transform(100)

print("\n[6] HETERODYNING")
for key, value in result.items():
    print(key, ":", value)

print("\n===== TEST COMPLETED =====")
