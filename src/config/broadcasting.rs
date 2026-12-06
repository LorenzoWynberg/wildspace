use laravel::config::broadcasting::{Broadcasting, Reverb};
use laravel::config::{self, Env};
use laravel::time::ToSpan;

/// Plants are written before they are broadcast, and clients heal from a missed broadcast by
/// refetching, so a slow Reverb (one waking on Render's free tier) holds a write for two seconds at
/// most rather than the default ten.
#[config::section]
fn broadcasting(env: &Env) -> Broadcasting {
    let mut broadcasting = Broadcasting::from_env(env);

    let mut reverb = Reverb::from_env(env);
    reverb.timeout = 2.seconds().into();
    broadcasting.add_connection("reverb", reverb);

    broadcasting
}
