import { Decoder, Encoder } from 'cbor-x';
import { bech32 } from 'bech32';
import { ed25519 } from '@noble/curves/ed25519';
import { blake2b } from '@noble/hashes/blake2b';

const decoder = new Decoder({ mapsAsObjects: false });
const encoder = new Encoder({ mapsAsObjects: false, tagUint8Array: false });
const equal = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
function hex(value) {
  if (typeof value !== 'string' || value.length > 8192 || !/^(?:[a-fA-F0-9]{2})+$/.test(value)) throw new Error('Invalid hex');
  return Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
}
export function paymentAddress(address) {
  const decoded = bech32.decode(address, 200);
  const bytes = Uint8Array.from(bech32.fromWords(decoded.words));
  const type = bytes[0] >> 4;
  if (decoded.prefix !== 'addr_test' || (bytes[0] & 15) !== 0 || ![0, 2, 4, 6].includes(type)) throw new Error('Unsupported address');
  if ((type === 0 || type === 2) && bytes.length !== 57) throw new Error('Invalid address');
  if (type === 6 && bytes.length !== 29) throw new Error('Invalid address');
  if (type === 4 && bytes.length < 32) throw new Error('Invalid address');
  return bytes;
}
export function verifyCip8(address, message, proof) {
  try {
    const addressBytes = paymentAddress(address);
    const cose = decoder.decode(hex(proof.signature));
    const key = decoder.decode(hex(proof.key));
    if (!Array.isArray(cose) || cose.length !== 4 || !(key instanceof Map)) return false;
    const [protectedBytes, unprotected, payload, signature] = cose;
    if (!(protectedBytes instanceof Uint8Array) || !(unprotected instanceof Map) || !(payload instanceof Uint8Array) || !(signature instanceof Uint8Array)) return false;
    const headers = decoder.decode(protectedBytes);
    if (!(headers instanceof Map) || headers.get(1) !== -8 || unprotected.get('hashed') !== false || headers.has('hashed') || unprotected.has(1) || unprotected.has('address')) return false;
    const signedAddress = headers.get('address');
    const publicKey = key.get(-2);
    if (!(signedAddress instanceof Uint8Array) || !equal(signedAddress, addressBytes) || !(publicKey instanceof Uint8Array) || publicKey.length !== 32 || key.get(1) !== 1 || key.get(3) !== -8 || key.get(-1) !== 6) return false;
    if (!equal(blake2b(publicKey, { dkLen: 28 }), addressBytes.slice(1, 29))) return false;
    if (!equal(payload, new TextEncoder().encode(message))) return false;
    return ed25519.verify(signature, encoder.encode(['Signature1', protectedBytes, new Uint8Array(), payload]), publicKey);
  } catch { return false; }
}
