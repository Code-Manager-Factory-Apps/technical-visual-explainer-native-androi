//! Peer trust and invitation state used by the native transport adapter.
//!
//! Socket discovery and TLS are supplied by the platform adapter. The adapter must
//! bind the TLS certificate to `IdentityProof`, and must keep private keys in the OS
//! keystore. This module deliberately has no insecure TLS fallback.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub type DeviceId = String;
pub type Fingerprint = String;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invitation {
    pub version: u8,
    pub endpoint: String,
    pub identity: Fingerprint,
    pub token: String,
    pub expires_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InviteError { Invalid, Expired, Replayed, AttemptsExceeded, WrongCode }

/// Stores one-use invitation nonces and short-code attempt state in memory.
/// Persist only paired device grants; outstanding invitations expire on restart.
pub struct InvitationBook {
    used_tokens: HashSet<String>,
    codes: HashMap<String, CodeState>,
    max_attempts: u8,
}
struct CodeState { token: String, expires_at: u64, attempts: u8 }

impl InvitationBook {
    pub fn new(max_attempts: u8) -> Self {
        Self { used_tokens: HashSet::new(), codes: HashMap::new(), max_attempts: max_attempts.max(1) }
    }

    pub fn validate_qr(&mut self, invite: &Invitation, now: u64) -> Result<(), InviteError> {
        if invite.version != 1 || invite.endpoint.is_empty() || invite.token.len() < 24 || invite.identity.is_empty() {
            return Err(InviteError::Invalid);
        }
        if invite.expires_at <= now { return Err(InviteError::Expired); }
        if self.used_tokens.contains(&invite.token) { return Err(InviteError::Replayed); }
        self.used_tokens.insert(invite.token.clone());
        Ok(())
    }

    /// Codes must be generated with a cryptographic RNG by the adapter. This method
    /// binds that code to an expiring one-use token and applies a strict attempt cap.
    pub fn register_code(&mut self, code: String, token: String, expires_at: u64) -> Result<(), InviteError> {
        if code.len() < 6 || !code.bytes().all(|b| b.is_ascii_alphanumeric()) || token.len() < 24 {
            return Err(InviteError::Invalid);
        }
        if self.codes.contains_key(&code) { return Err(InviteError::Invalid); }
        self.codes.insert(code, CodeState { token, expires_at, attempts: 0 });
        Ok(())
    }

    pub fn redeem_code(&mut self, code: &str, candidate: &str, now: u64) -> Result<String, InviteError> {
        let outcome = {
            let state = self.codes.get_mut(code).ok_or(InviteError::WrongCode)?;
            if state.expires_at <= now { 0 }
            else if state.attempts >= self.max_attempts { 1 }
            else if state.token != candidate {
                state.attempts += 1;
                if state.attempts >= self.max_attempts { 1 } else { 2 }
            } else { 3 }
        };
        if outcome == 0 { self.codes.remove(code); return Err(InviteError::Expired); }
        if outcome == 1 { self.codes.remove(code); return Err(InviteError::AttemptsExceeded); }
        if outcome == 2 { return Err(InviteError::WrongCode); }
        let token = self.codes.remove(code).ok_or(InviteError::Invalid)?.token;
        if !self.used_tokens.insert(token.clone()) { return Err(InviteError::Replayed); }
        Ok(token)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustedDevice { pub id: DeviceId, pub fingerprint: Fingerprint, pub label: String, pub paired_at: u64 }

/// Trust records are intended to be serialized only through the OS secure-storage adapter.
#[derive(Default)]
pub struct TrustStore { devices: HashMap<DeviceId, TrustedDevice>, revoked: HashSet<DeviceId> }
impl TrustStore {
    pub fn approve(&mut self, device: TrustedDevice) {
        self.revoked.remove(&device.id);
        self.devices.insert(device.id.clone(), device);
    }
    pub fn is_trusted(&self, id: &str, presented_fingerprint: &str) -> bool {
        !self.revoked.contains(id) && self.devices.get(id).is_some_and(|d| d.fingerprint == presented_fingerprint)
    }
    /// Revocation also tells the adapter to close the active channel and drop queued sends.
    pub fn revoke(&mut self, id: &str) -> bool {
        let existed = self.devices.remove(id).is_some();
        self.revoked.insert(id.to_owned());
        existed
    }
    pub fn paired(&self) -> impl Iterator<Item = &TrustedDevice> { self.devices.values() }
}

pub fn unix_seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO).as_secs()
}

/// Adapter contract: use an audited PAKE for short-code pairing and mutually
/// authenticated TLS 1.3 for every native channel; never derive TLS keys directly
/// from the displayed code. The resulting peer certificate fingerprint is compared
/// with the invitation before asking the user to approve and persist trust.
pub trait SecureChannel {
    type Error;
    fn connect_tls13(&self, endpoint: &str, expected_fingerprint: &str) -> Result<(), Self::Error>;
    fn close(&self, device: &str);
}
