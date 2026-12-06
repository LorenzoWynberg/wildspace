use laravel::auth::Authenticatable;
use laravel::hash::PasswordHash;
use laravel::model::model;
use laravel::time::Timestamp;
use sha2::{Digest, Sha256};

/// The prototype's critter body colours, handed out by guest id so every client agrees on them.
const COLOURS: [&str; 6] = ["#f0a35e", "#7ec4e0", "#c99ae0", "#f3d36b", "#f08fa8", "#8fd0a0"];

#[model]
pub struct Guest {
    pub id: u64,
    pub name: String,
    #[serde(skip)]
    pub token_hash: String,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Guest {
    pub fn hash_token(token: &str) -> String {
        hex::encode(Sha256::digest(token))
    }

    pub fn colour(&self) -> &'static str {
        COLOURS[(self.id % COLOURS.len() as u64) as usize]
    }
}

impl Authenticatable for Guest {
    type Id = u64;

    fn auth_id(&self) -> u64 {
        self.id
    }

    fn auth_password(&self) -> Option<&PasswordHash> {
        None
    }

    fn remember_token(&self) -> Option<&str> {
        None
    }
}
