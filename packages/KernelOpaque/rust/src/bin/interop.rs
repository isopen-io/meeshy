//! Outil d'interopérabilité : lit une commande JSON par ligne sur l'entrée
//! standard, rend une réponse JSON par ligne. Piloté par `scripts/interop.mjs`
//! contre le serveur OPAQUE de la passerelle (`@serenity-kit/opaque`).
use kernel_opaque_ffi::*;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or_default().to_string()
}

fn main() {
    let stdin = io::stdin();
    let mut out = io::stdout();
    for line in stdin.lock().lines() {
        let cmd: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let reply = match cmd["op"].as_str().unwrap() {
            "startRegistration" => {
                let r = start_registration(s(&cmd, "password")).unwrap();
                json!({"clientRegistrationState": r.client_registration_state, "registrationRequest": r.registration_request})
            }
            "finishRegistration" => {
                let r = finish_registration(s(&cmd, "password"), s(&cmd, "clientRegistrationState"), s(&cmd, "registrationResponse")).unwrap();
                json!({"registrationRecord": r.registration_record, "exportKey": r.export_key, "serverStaticPublicKey": r.server_static_public_key})
            }
            "startLogin" => {
                let r = start_login(s(&cmd, "password")).unwrap();
                json!({"clientLoginState": r.client_login_state, "startLoginRequest": r.start_login_request})
            }
            "finishLogin" => match finish_login(s(&cmd, "password"), s(&cmd, "clientLoginState"), s(&cmd, "loginResponse")).unwrap() {
                Some(r) => json!({"finishLoginRequest": r.finish_login_request, "sessionKey": r.session_key, "exportKey": r.export_key}),
                None => Value::Null,
            },
            other => json!({"error": other}),
        };
        writeln!(out, "{}", reply).unwrap();
        out.flush().unwrap();
    }
}
