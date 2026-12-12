import hashlib
import json


def get_public_key_fingerprint(public_key: dict) -> str | None:
    """Return the VØIDEN fingerprint for a valid ECDH P-256 public JWK."""
    if (
        public_key.get("kty") != "EC"
        or public_key.get("crv") != "P-256"
        or not isinstance(public_key.get("x"), str)
        or not isinstance(public_key.get("y"), str)
        or not public_key["x"]
        or not public_key["y"]
    ):
        return None

    canonical_key = json.dumps(
        {
            "crv": public_key["crv"],
            "kty": public_key["kty"],
            "x": public_key["x"],
            "y": public_key["y"],
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical_key.encode("utf-8")).hexdigest()
