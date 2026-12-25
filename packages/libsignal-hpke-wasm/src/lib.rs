// SPDX-License-Identifier: AGPL-3.0-only
//! L'HPKE de libsignal pour My Kernel sur le web (#25160).
//!
//! Aucune primitive ici : chaque opération appelle `libsignal-core` et
//! `signal-crypto` au tag de la version commune (RFC 9180, mode base,
//! DHKEM X25519-HKDF-SHA256, HKDF-SHA256, AES-256-GCM). Un scellé porte l'octet
//! de type de libsignal, la clé encapsulée, puis le chiffré et son étiquette.
//! Aucun état ne reste entre deux appels, et aucune erreur ne dit pourquoi.

use libsignal_core::curve::{KeyPair, PrivateKey, PublicKey};
use rand::TryRngCore;
use rand::rngs::OsRng;
use signal_crypto::{SimpleHpkeReceiver, SimpleHpkeSender};
use wasm_bindgen::prelude::*;

type Bridged<T> = Result<T, JsError>;

fn refused<E>(_: E) -> JsError {
    JsError::new("libsignal hpke: refused")
}

/// Une paire X25519 neuve : 32 octets privés, puis les 33 octets publics.
#[wasm_bindgen(js_name = generateKeyPair)]
pub fn generate_key_pair() -> Vec<u8> {
    let pair = KeyPair::generate(&mut OsRng.unwrap_err());
    let mut bytes = pair.private_key.serialize();
    bytes.extend_from_slice(&pair.public_key.serialize());
    bytes
}

/// Les 33 octets publics (`0x05` puis X25519) d'une clé privée.
#[wasm_bindgen(js_name = publicKeyOf)]
pub fn public_key_of(private_key: &[u8]) -> Bridged<Vec<u8>> {
    let key = PrivateKey::deserialize(private_key).map_err(refused)?;
    Ok(key.public_key().map_err(refused)?.serialize().into_vec())
}

#[wasm_bindgen]
pub fn seal(public_key: &[u8], info: &[u8], aad: &[u8], plaintext: &[u8]) -> Bridged<Vec<u8>> {
    let key = PublicKey::deserialize(public_key).map_err(refused)?;
    key.seal(info, aad, plaintext).map_err(refused)
}

#[wasm_bindgen]
pub fn open(private_key: &[u8], info: &[u8], aad: &[u8], sealed: &[u8]) -> Bridged<Vec<u8>> {
    let key = PrivateKey::deserialize(private_key).map_err(refused)?;
    key.open(info, aad, sealed).map_err(refused)
}
