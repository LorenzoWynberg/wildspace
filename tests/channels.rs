use app::models::Guest;
use laravel::testing::prelude::*;

fn app_with_reverb() -> Application {
    app::testing::configure()
        .with_envs([
            ("BROADCAST_CONNECTION", "reverb"),
            ("REVERB_APP_ID", "wildspace"),
            ("REVERB_APP_KEY", "0123456789abcdef"),
            ("REVERB_APP_SECRET", "secret"),
        ])
        .create()
}

async fn guest(app: &Application, name: &str) -> (u64, String) {
    let response = app.post("/api/guests").json(json!({ "name": name })).await;
    let guest = response.json();

    (
        guest["guest"]["id"].as_u64().unwrap(),
        guest["token"].as_str().unwrap().to_owned(),
    )
}

fn subscribe(channel: &str) -> serde_json::Value {
    json!({ "socket_id": "123.456", "channel_name": channel })
}

#[laravel::test(app = app_with_reverb)]
async fn guests_join_the_world_as_themselves(app: Application) {
    let (id, token) = guest(&app, "Lore").await;

    let response = app
        .post("/broadcasting/auth")
        .token(&token)
        .json(subscribe("presence-world"))
        .await;

    response.assert_ok();
    let body = response.json();
    let channel_data: serde_json::Value = serde_json::from_str(body["channel_data"].as_str().unwrap()).unwrap();
    let colour = Guest::find_or_fail(id).await.unwrap().colour();
    assert_eq!(
        channel_data,
        json!({
            "user_id": id.to_string(),
            "user_info": { "id": id, "name": "Lore", "colour": colour },
        })
    );
    assert!(body["auth"].as_str().unwrap().starts_with("0123456789abcdef:"));
}

#[laravel::test(app = app_with_reverb)]
async fn the_world_is_closed_without_a_guest_token(app: Application) {
    app.post("/broadcasting/auth")
        .json(subscribe("presence-world"))
        .await
        .assert_unauthorized();
    app.post("/broadcasting/auth")
        .token("not-a-real-token")
        .json(subscribe("presence-world"))
        .await
        .assert_unauthorized();
}

#[laravel::test(app = app_with_reverb)]
async fn only_the_world_channel_is_open(app: Application) {
    let (_, token) = guest(&app, "Lore").await;

    for channel in ["private-guests.1", "presence-elsewhere", "private-world"] {
        app.post("/broadcasting/auth")
            .token(&token)
            .json(subscribe(channel))
            .await
            .assert_forbidden();
    }
}
