use app::events::{BugReleased, PlantPlanted, PlantWatered};
use laravel::broadcast;
use laravel::testing::prelude::*;

async fn guest_token(app: &Application, name: &str) -> String {
    let response = app.post("/api/guests").json(json!({ "name": name })).await;

    response.json()["token"].as_str().unwrap().to_owned()
}

fn app_with_reverb_down() -> Application {
    app::testing::configure()
        .with_envs([
            ("BROADCAST_CONNECTION", "reverb"),
            ("REVERB_APP_ID", "wildspace"),
            ("REVERB_APP_KEY", "0123456789abcdef"),
            ("REVERB_APP_SECRET", "secret"),
            ("REVERB_HOST", "127.0.0.1"),
            ("REVERB_PORT", "1"),
            ("REVERB_SCHEME", "http"),
        ])
        .create()
}

#[laravel::test]
async fn planting_broadcasts_the_snapshot_to_everyone_else_in_the_world(app: Application) {
    app.freeze_second();
    let broadcasts = broadcast::fake();
    let token = guest_token(&app, "Lore").await;

    let response = app
        .post("/api/plants")
        .token(&token)
        .header("x-socket-id", "123.456")
        .json(json!({ "species": "flower", "x": 1.0, "z": 1.0 }))
        .await;
    response.assert_created();
    let plant = response.json();

    broadcasts.assert_broadcasted_times::<PlantPlanted>(1);
    broadcasts.assert_broadcasted_where::<PlantPlanted>(|event| {
        event.channels == ["presence-world"]
            && event.payload == json!({ "plant": plant })
            && event.socket.as_deref() == Some("123.456")
            && !event.queued
    });

    app.post("/api/plants")
        .token(&token)
        .header("x-socket-id", "not-a-socket")
        .json(json!({ "species": "flower", "x": -1.0, "z": -1.0 }))
        .await
        .assert_created();

    broadcasts.assert_broadcasted_times::<PlantPlanted>(2);
    broadcasts.assert_broadcasted_where::<PlantPlanted>(|event| {
        event.payload["plant"]["x"] == -1.0 && event.socket.is_none()
    });
}

#[laravel::test]
async fn watering_broadcasts_the_watered_snapshot(app: Application) {
    app.freeze_second();
    let broadcasts = broadcast::fake();
    let planter = guest_token(&app, "Lore").await;
    let waterer = guest_token(&app, "Ozner").await;
    let planted = app
        .post("/api/plants")
        .token(&planter)
        .json(json!({ "species": "tree", "x": 2.0, "z": 2.0 }))
        .await;
    let id = planted.json()["id"].as_u64().unwrap();

    let watered = app
        .post(format!("/api/plants/{id}/water"))
        .token(&waterer)
        .json(json!({}))
        .await;
    watered.assert_ok();
    let plant = watered.json();

    broadcasts.assert_broadcasted_times::<PlantPlanted>(1);
    broadcasts.assert_broadcasted_times::<PlantWatered>(1);
    broadcasts.assert_broadcasted_where::<PlantWatered>(|event| {
        event.channels == ["presence-world"] && event.payload == json!({ "plant": plant })
    });
}

#[laravel::test]
async fn releasing_a_bug_broadcasts_it_to_everyone_else_in_the_world(app: Application) {
    app.freeze_second();
    let broadcasts = broadcast::fake();
    let token = guest_token(&app, "Lore").await;

    let response = app
        .post("/api/bugs")
        .token(&token)
        .header("x-socket-id", "123.456")
        .json(json!({ "species": "bee", "x": 1.0, "z": 1.0 }))
        .await;
    response.assert_created();
    let bug = response.json();

    broadcasts.assert_broadcasted_times::<BugReleased>(1);
    broadcasts.assert_broadcasted_where::<BugReleased>(|event| {
        event.channels == ["presence-world"]
            && event.payload == json!({ "bug": bug })
            && event.socket.as_deref() == Some("123.456")
            && !event.queued
    });
}

#[laravel::test(app = app_with_reverb_down)]
async fn a_failed_broadcast_keeps_the_write(app: Application) {
    let token = guest_token(&app, "Lore").await;

    let planted = app
        .post("/api/plants")
        .token(&token)
        .json(json!({ "species": "flower", "x": 3.0, "z": 3.0 }))
        .await;
    planted.assert_created();
    let id = planted.json()["id"].as_u64().unwrap();

    app.post(format!("/api/plants/{id}/water"))
        .token(&token)
        .json(json!({}))
        .await
        .assert_ok();
    app.assert_database_has("plants", json!({ "id": id })).await;
}
