"""Encryption of vendor tokens at rest (NFR-9: refresh tokens encrypted in the column).

AES-256-GCM with a random 96-bit nonce per value. The associated data binds each ciphertext to its
user, provider and field, so a value copied into another row or field does not decrypt. The key
comes from VITALIQ_VENDOR_TOKEN_KEY (32 bytes, base64) and never reaches the database or logs.
"""

from __future__ import annotations

import base64
import binascii
import os
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_VERSION = b"\x01"


class TokenCryptoError(Exception):
    """Key missing or invalid, or a value that does not decrypt. Never contains token text."""


class TokenCipher:
    def __init__(self, key_b64: str) -> None:
        try:
            key = base64.b64decode(key_b64, validate=True)
        except (binascii.Error, ValueError):
            raise TokenCryptoError("vendor token key is not valid base64") from None
        if len(key) != 32:
            raise TokenCryptoError("vendor token key must be 32 bytes")
        self._aead = AESGCM(key)

    @staticmethod
    def _aad(user_id: UUID, provider: str, field: str) -> bytes:
        return f"vitaliq.vendor_tokens|{user_id}|{provider}|{field}".encode()

    def encrypt(self, value: str, *, user_id: UUID, provider: str, field: str) -> bytes:
        nonce = os.urandom(12)
        return (
            _VERSION + nonce + self._aead.encrypt(nonce, value.encode(), self._aad(user_id, provider, field))
        )

    def decrypt(self, blob: bytes, *, user_id: UUID, provider: str, field: str) -> str:
        if len(blob) < 1 + 12 + 16 or blob[:1] != _VERSION:
            raise TokenCryptoError("unrecognised token ciphertext")
        try:
            plain = self._aead.decrypt(blob[1:13], blob[13:], self._aad(user_id, provider, field))
        except InvalidTag:
            raise TokenCryptoError("token ciphertext does not match this row") from None
        return plain.decode()
