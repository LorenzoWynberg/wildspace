use app::models::{Guest, Plant, Species};
use laravel::model::create;
use laravel::testing::prelude::*;

async fn guest_token(app: &Application, name: &str) -> String {
    let response = app.post("/api/guests").json(json!({ "name": name })).await;

    response.json()["token"].as_str().unwrap().to_owned()
}

async fn plant(app: &Application, token: &str, species: &str, x: f64) -> u64 {
    let response = app
        .post("/api/plants")
        .token(token)
        .json(json!({ "species": species, "x": x, "z": 0.0 }))
        .await;

    response.json()["id"].as_u64().unwrap()
}

async fn water(app: &Application, token: &str, id: u64) {
    app.post(format!("/api/plants/{id}/water"))
        .token(token)
        .json(json!({}))
        .await
        .assert_ok();
}

#[laravel::test]
async fn the_world_needs_a_guest_token(app: Application) {
    app.get("/api/world").await.assert_unauthorized();
    app.get("/api/world")
        .token("not-a-real-token")
        .await
        .assert_unauthorized();
}

#[laravel::test]
async fn the_world_snapshot_lists_the_plants(app: Application) {
    let token = guest_token(&app, "Lore").await;
    let flower = plant(&app, &token, "flower", 1.0).await;
    let tree = plant(&app, &token, "tree", 5.0).await;

    app.get("/api/world")
        .token(&token)
        .await
        .assert_ok()
        .assert_exact_json_structure(json!({
            "now": null,
            "plants": {
                "*": ["id", "species", "x", "z", "stage", "stage_progress", "planted_by", "updated_at"],
            },
            "bugs": [],
        }))
        .assert_json(json!({
            "plants": [
                { "id": flower, "species": "flower", "planted_by": "Lore" },
                { "id": tree, "species": "tree", "planted_by": "Lore" },
            ],
        }));
}

#[laravel::test]
async fn world_plants_grow_through_their_stages_over_time(app: Application) {
    app.freeze_second();
    let token = guest_token(&app, "Lore").await;
    plant(&app, &token, "flower", 1.0).await;

    let field = |path: &'static str| {
        let app = &app;
        let token = &token;
        async move { app.get("/api/world").token(token).await.json()["plants"][0][path].clone() }
    };

    assert_eq!(field("stage").await, json!(0));
    assert_eq!(field("stage_progress").await, json!(0.0));

    app.travel(1.minute());
    assert_eq!(field("stage").await, json!(0));
    assert_eq!(field("stage_progress").await, json!(0.5));

    app.travel(1.minute());
    assert_eq!(field("stage").await, json!(1));

    app.travel(5.minutes());
    assert_eq!(field("stage").await, json!(2));
    assert_eq!(field("stage_progress").await, json!(1.0));
}

#[laravel::test]
async fn world_plants_grow_twice_as_fast_for_ten_minutes_after_watering(app: Application) {
    app.freeze_second();
    let token = guest_token(&app, "Lore").await;
    let dry = plant(&app, &token, "tree", 1.0).await;
    let watered = plant(&app, &token, "tree", 5.0).await;
    water(&app, &token, watered).await;

    app.travel(150.seconds());

    app.get("/api/world").token(&token).await.assert_json(json!({
        "plants": [
            { "id": dry, "stage": 0, "stage_progress": 0.5 },
            { "id": watered, "stage": 1, "stage_progress": 0.0 },
        ],
    }));
}

#[laravel::test]
async fn the_world_snapshot_shows_only_the_newest_plants(app: Application) {
    let token = guest_token(&app, "Lore").await;
    let guest = Guest::first_where(Guest::token_hash.eq(Guest::hash_token(&token)))
        .await
        .unwrap()
        .unwrap();
    // Seeded directly: planting this many over HTTP would run into the API's rate limit.
    let mut ids = Vec::new();
    for row in 0..15 {
        for column in 0..15 {
            let plant = create!(Plant {
                guest: &guest,
                species: Species::Flower,
                x: column as f64 - 7.0,
                z: row as f64 - 7.0,
            })
            .await
            .unwrap();
            ids.push(plant.id);
        }
    }

    let world = app.get("/api/world").token(&token).await.json();
    let shown: Vec<u64> = world["plants"]
        .as_array()
        .unwrap()
        .iter()
        .map(|plant| plant["id"].as_u64().unwrap())
        .collect();

    assert_eq!(shown, ids[5..]);
}

#[laravel::test]
async fn the_world_snapshot_lists_bugs_released_in_the_last_half_hour(app: Application) {
    app.freeze_second();
    let token = guest_token(&app, "Lore").await;
    let release = |species: &'static str| {
        let app = &app;
        let token = &token;
        async move {
            let response = app
                .post("/api/bugs")
                .token(token)
                .json(json!({ "species": species, "x": 1.0, "z": 2.0 }))
                .await;
            response.json()["id"].as_u64().unwrap()
        }
    };
    release("butterfly").await;
    app.travel(20.minutes());
    let bee = release("bee").await;

    app.travel(11.minutes());

    let world = app.get("/api/world").token(&token).await;
    assert_eq!(world.json()["bugs"].as_array().unwrap().len(), 1);
    world
        .assert_exact_json_structure(json!({
            "now": null,
            "plants": [],
            "bugs": { "*": ["id", "species", "x", "z", "released_by", "released_at"] },
        }))
        .assert_json(json!({
            "bugs": [{ "id": bee, "species": "bee", "x": 1.0, "z": 2.0, "released_by": "Lore" }],
        }));
}
