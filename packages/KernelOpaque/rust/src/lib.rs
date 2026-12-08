//! My Kernel — le côté CLIENT d'OPAQUE (RFC 9807), lié en Swift (UniFFI).
//!
//! Le code du Kernel ne quitte jamais l'appareil : seuls des messages du
//! protocole partent vers la passerelle, qui tient la clé OPRF. Chaque essai
//! exige donc le serveur, et passe par son compteur d'échecs.
//!
//! Compatibilité fil à fil avec `@serenity-kit/opaque` 1.1.0 (passerelle) :
//! - opaque-ke 4.0.1, Ristretto255, TripleDH sur SHA-512 ;
//! - KSF Argon2id t=3, m=65536 Kio, p=4, sel nul (« memory-constrained ») ;
//! - messages et états en base64url SANS bourrage ;
//! - identité serveur `meeshy-kernel`, identité client par défaut (sa clé publique).
//!
//! Vérifié par `src/bin/interop.rs` + `scripts/interop.mjs` contre le serveur
//! réel de la passerelle.

use argon2::{Algorithm, Argon2, ParamsBuilder, Version};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine as _};
use generic_array::{ArrayLength, GenericArray};
use opaque_ke::ciphersuite::CipherSuite;
use opaque_ke::errors::InternalError;
use opaque_ke::ksf::Ksf;
use opaque_ke::{
    ClientLogin, ClientLoginFinishParameters, ClientRegistration,
    ClientRegistrationFinishParameters, CredentialResponse, Identifiers, RegistrationResponse,
};
use rand::rngs::OsRng;

uniffi::setup_scaffolding!();

/// L'identité serveur liée à chaque échange (miroir de `KERNEL_OPAQUE_SERVER_IDENTIFIER`).
pub const KERNEL_SERVER_IDENTIFIER: &str = "meeshy-kernel";

struct KernelCipherSuite;

impl CipherSuite for KernelCipherSuite {
    type OprfCs = opaque_ke::Ristretto255;
    type KeyExchange = opaque_ke::TripleDh<opaque_ke::Ristretto255, sha2::Sha512>;
    type Ksf = KernelKsf;
}

struct KernelKsf {
    argon: Argon2<'static>,
}

impl Default for KernelKsf {
    fn default() -> Self {
        let mut params = ParamsBuilder::default();
        params.t_cost(3);
        params.m_cost(1 << 16);
        params.p_cost(4);
        let params = params.build().expect("paramètres Argon2id valides");
        Self { argon: Argon2::new(Algorithm::Argon2id, Version::V0x13, params) }
    }
}

impl Ksf for KernelKsf {
    fn hash<L: ArrayLength<u8>>(&self, input: GenericArray<u8, L>) -> Result<GenericArray<u8, L>, InternalError> {
        let mut output = GenericArray::default();
        self.argon
            .hash_password_into(&input, &[0; argon2::RECOMMENDED_SALT_LEN], &mut output)
            .map_err(|_| InternalError::KsfError)?;
        Ok(output)
    }
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum KernelOpaqueError {
    #[error("message mal encodé : {context}")]
    Encoding { context: String },
    #[error("protocole OPAQUE : {context}")]
    Protocol { context: String },
}

fn decode(context: &str, value: &str) -> Result<Vec<u8>, KernelOpaqueError> {
    B64.decode(value).map_err(|_| KernelOpaqueError::Encoding { context: context.to_string() })
}

fn protocol(context: &str) -> impl Fn(opaque_ke::errors::ProtocolError) -> KernelOpaqueError + '_ {
    move |_| KernelOpaqueError::Protocol { context: context.to_string() }
}

fn identifiers() -> Identifiers<'static> {
    Identifiers { client: None, server: Some(KERNEL_SERVER_IDENTIFIER.as_bytes()) }
}

#[derive(uniffi::Record)]
pub struct RegistrationStart {
    pub client_registration_state: String,
    pub registration_request: String,
}

#[derive(uniffi::Record)]
pub struct RegistrationFinish {
    pub registration_record: String,
    /// 64 octets, base64url : la racine de la KEK. Ne quitte jamais l'appareil.
    pub export_key: String,
    pub server_static_public_key: String,
}

#[derive(uniffi::Record)]
pub struct LoginStart {
    pub client_login_state: String,
    pub start_login_request: String,
}

#[derive(uniffi::Record)]
pub struct LoginFinish {
    pub finish_login_request: String,
    pub session_key: String,
    pub export_key: String,
    pub server_static_public_key: String,
}

#[uniffi::export]
pub fn start_registration(password: String) -> Result<RegistrationStart, KernelOpaqueError> {
    let result = ClientRegistration::<KernelCipherSuite>::start(&mut OsRng, password.as_bytes())
        .map_err(protocol("start registration"))?;
    Ok(RegistrationStart {
        client_registration_state: B64.encode(result.state.serialize()),
        registration_request: B64.encode(result.message.serialize()),
    })
}

#[uniffi::export]
pub fn finish_registration(
    password: String,
    client_registration_state: String,
    registration_response: String,
) -> Result<RegistrationFinish, KernelOpaqueError> {
    let state = ClientRegistration::<KernelCipherSuite>::deserialize(&decode("clientRegistrationState", &client_registration_state)?)
        .map_err(protocol("clientRegistrationState"))?;
    let response = RegistrationResponse::<KernelCipherSuite>::deserialize(&decode("registrationResponse", &registration_response)?)
        .map_err(protocol("registrationResponse"))?;
    let ksf = KernelKsf::default();
    let params = ClientRegistrationFinishParameters::new(identifiers(), Some(&ksf));
    let result = state
        .finish(&mut OsRng, password.as_bytes(), response, params)
        .map_err(protocol("finish registration"))?;
    Ok(RegistrationFinish {
        registration_record: B64.encode(result.message.serialize()),
        export_key: B64.encode(result.export_key),
        server_static_public_key: B64.encode(result.server_s_pk.serialize()),
    })
}

#[uniffi::export]
pub fn start_login(password: String) -> Result<LoginStart, KernelOpaqueError> {
    let result = ClientLogin::<KernelCipherSuite>::start(&mut OsRng, password.as_bytes())
        .map_err(protocol("start login"))?;
    Ok(LoginStart {
        client_login_state: B64.encode(result.state.serialize()),
        start_login_request: B64.encode(result.message.serialize()),
    })
}

/// `None` quand le code est FAUX : le client le sait sans rien envoyer, et
/// déclare alors l'abandon (`/me/kernel/unlock/abort`) pour que l'échec compte.
#[uniffi::export]
pub fn finish_login(
    password: String,
    client_login_state: String,
    login_response: String,
) -> Result<Option<LoginFinish>, KernelOpaqueError> {
    let state = ClientLogin::<KernelCipherSuite>::deserialize(&decode("clientLoginState", &client_login_state)?)
        .map_err(protocol("clientLoginState"))?;
    let response = CredentialResponse::<KernelCipherSuite>::deserialize(&decode("loginResponse", &login_response)?)
        .map_err(protocol("loginResponse"))?;
    let ksf = KernelKsf::default();
    let params = ClientLoginFinishParameters::new(None, identifiers(), Some(&ksf));
    match state.finish(&mut OsRng, password.as_bytes(), response, params) {
        Ok(result) => Ok(Some(LoginFinish {
            finish_login_request: B64.encode(result.message.serialize()),
            session_key: B64.encode(result.session_key),
            export_key: B64.encode(result.export_key),
            server_static_public_key: B64.encode(result.server_s_pk.serialize()),
        })),
        Err(_) => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use opaque_ke::{CredentialFinalization, CredentialRequest, RegistrationRequest, RegistrationUpload, ServerLogin, ServerLoginParameters, ServerRegistration, ServerSetup};

    /// Inscription auprès d'un serveur, puis connexion. `login_on_another_server`
    /// mène la connexion contre un serveur au `ServerSetup` DIFFÉRENT (autre clé
    /// OPRF, autre clé statique) qui sert pourtant l'enregistrement d'origine.
    fn server_round(password: &str, wrong: Option<&str>, login_on_another_server: bool) -> (String, Option<String>) {
        let setup = ServerSetup::<KernelCipherSuite>::new(&mut OsRng);
        let login_setup = if login_on_another_server { ServerSetup::<KernelCipherSuite>::new(&mut OsRng) } else { setup.clone() };
        let cred = b"kernel:vault:1:VAULT";
        let reg = start_registration(password.into()).unwrap();
        let req = RegistrationRequest::deserialize(&B64.decode(&reg.registration_request).unwrap()).unwrap();
        let resp = ServerRegistration::<KernelCipherSuite>::start(&setup, req, cred).unwrap();
        let fin = finish_registration(password.into(), reg.client_registration_state, B64.encode(resp.message.serialize())).unwrap();
        let record = ServerRegistration::finish(RegistrationUpload::<KernelCipherSuite>::deserialize(&B64.decode(&fin.registration_record).unwrap()).unwrap());

        let attempt = wrong.unwrap_or(password);
        let login = start_login(attempt.into()).unwrap();
        let creq = CredentialRequest::deserialize(&B64.decode(&login.start_login_request).unwrap()).unwrap();
        let params = ServerLoginParameters { context: None, identifiers: identifiers() };
        let started = ServerLogin::start(&mut OsRng, &login_setup, Some(record), creq, cred, params).unwrap();
        let done = finish_login(attempt.into(), login.client_login_state, B64.encode(started.message.serialize())).unwrap();
        let export = done.as_ref().map(|d| d.export_key.clone());
        if let Some(d) = done {
            let fin = CredentialFinalization::deserialize(&B64.decode(&d.finish_login_request).unwrap()).unwrap();
            started.state.finish(fin, ServerLoginParameters { context: None, identifiers: identifiers() }).unwrap();
        }
        (fin.export_key, export)
    }

    #[test]
    fn same_code_same_export_key() {
        let (registered, login) = server_round("483920", None, false);
        assert_eq!(Some(registered), login);
    }

    #[test]
    fn wrong_code_yields_none() {
        let (_, login) = server_round("483920", Some("483921"), false);
        assert!(login.is_none());
    }

    /// Le bon code, mais la connexion est servie par un serveur qui n'est pas
    /// celui de l'inscription (autre `ServerSetup`) : le client le refuse en
    /// rendant `None`, sans exporter de clé et sans erreur.
    #[test]
    fn right_code_against_a_server_with_another_setup_yields_none() {
        let (_, login) = server_round("483920", None, true);
        assert!(login.is_none());
    }

    /// Réponse bien formée mais calculée pour une AUTRE requête (fixture figée
    /// `@serenity-kit/opaque` 1.1.0) : elle se désérialise, le MAC serveur ne
    /// correspond pas à cette requête, et le client rend `None` sans erreur.
    /// Même fixture que `KernelOpaqueProviderTests` (iOS).
    #[test]
    fn well_formed_response_to_another_request_yields_none_without_error() {
        const FOREIGN: &str = "BgPse4V-n0GcvgFLYut8prkKVyilAZyUAMJ9vBlqFgOiSaPhXLX6CTAjfbN1lwLvNV2-LMNACWFvnObkXc1EwmszjhRSNz7VRP5QarinssukTI-ZVY3UcWg65ZEpbmRY_fnuMeB7SCxcGm96GCcuqtTaI0zDhUmHGjCfJb3ESsTLqCYvine8Fpd90NdoDnpRU6DsZnvLK_XTDT3djq_8JzO_xuP01x25mkVyah0F9MZl6O97EAtDlZhGsZhzityKshoH_0LBG-x_LZm7WjAxdEN-TJTr0g3qrc39ScB8_UEaDt6669iVEzm_TpN9G5CJCmbi-lrpi9zCwGJXdOfETdijdsnotPrWJyyAzVUdRmslgBwrJaVuKvexQBby_WXJXoBJvkDXkfd66MznaUrj5bEkYpuMX1oc508imZmhBSE";
        assert!(CredentialResponse::<KernelCipherSuite>::deserialize(&B64.decode(FOREIGN).unwrap()).is_ok());
        let login = start_login("correct-horse-7".into()).unwrap();
        let outcome = finish_login("correct-horse-7".into(), login.client_login_state, FOREIGN.into());
        assert!(matches!(outcome, Ok(None)));
    }

    #[test]
    fn malformed_response_is_an_error_not_a_wrong_code() {
        let login = start_login("correct-horse-7".into()).unwrap();
        let outcome = finish_login("correct-horse-7".into(), login.client_login_state, "A".repeat(428));
        assert!(outcome.is_err());
    }
}
