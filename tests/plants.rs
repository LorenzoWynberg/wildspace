use laravel::testing::prelude::*;

async fn guest_token(app: &Application, name: &str) -> String {
    let response = app.post("/api/guests").json(json!({ "name": name })).await;

    response.json()["token"].as_str().unwrap().to_owned()
}

#[laravel::test]
async fn plants_need_a_guest_token(app: Application) {
    let token = guest_token(&app, "Lore").await;
    let planted = app
        .post("/api/plants")
        .token(&token)
        .json(json!({ "species": "flower", "x": 1.0, "z": 1.0 }))
        .await;
    let id = planted.json()["id"].as_u64().unwrap();

    app.post("/api/plants")
        .json(json!({ "species": "flower", "x": 5.0, "z": 5.0 }))
        .await
        .assert_unauthorized();

    app.post(format!("/api/plants/{id}/water"))
        .token("not-a-real-token")
        .json(json!({}))
        .await
        .assert_unauthorized();
}

#[laravel::test]
async fn plants_are_planted_by_the_guest_holding_the_token(app: Application) {
    let token = guest_token(&app, "Lore").await;

    let response = app
        .post("/api/plants")
        .token(&token)
        .json(json!({ "species": "tree", "x": 3.5, "z": -2.0 }))
        .await;

    response.assert_created().assert_json(json!({
        "species": "tree",
        "x": 3.5,
        "z": -2.0,
        "stage": 0,
        "planted_by": "Lore",
    }));

    let id = response.json()["id"].as_u64().unwrap();
    app.assert_database_has("plants", json!({ "id": id, "species": "tree", "x": 3.5, "z": -2.0 }))
        .await;
}

#[laravel::test]
async fn plants_stay_inside_the_valley(app: Application) {
    let token = guest_token(&app, "Lore").await;

    for (x, z) in [(24.5, 0.0), (0.0, -30.0), (18.0, 18.0)] {
        app.post("/api/plants")
            .token(&token)
            .json(json!({ "species": "flower", "x": x, "z": z }))
            .await
            .assert_unprocessable()
            .assert_invalid(&["x", "z"]);
    }

    app.assert_database_count("plants", 0).await;
}

#[laravel::test]
async fn plants_keep_their_distance_from_each_other(app: Application) {
    let token = guest_token(&app, "Lore").await;
    let plant = |x: f64, z: f64| {
        app.post("/api/plants")
            .token(&token)
            .json(json!({ "species": "flower", "x": x, "z": z }))
    };

    plant(1.0, 1.0).await.assert_created();
    plant(1.5, 1.5).await.assert_unprocessable().assert_invalid(&["x", "z"]);
    plant(1.8, 1.0).await.assert_created();

    app.assert_database_count("plants", 2).await;
}

#[laravel::test]
async fn plants_only_come_in_known_species(app: Application) {
    let token = guest_token(&app, "Lore").await;

    app.post("/api/plants")
        .token(&token)
        .json(json!({ "species": "cactus", "x": 1.0, "z": 1.0 }))
        .await
        .assert_unprocessable()
        .assert_invalid(&["species"]);
}

#[laravel::test]
async fn plants_can_be_watered_by_any_guest(app: Application) {
    app.freeze_second();
    let planter = guest_token(&app, "Lore").await;
    let waterer = guest_token(&app, "Ozner").await;

    let planted = app
        .post("/api/plants")
        .token(&planter)
        .json(json!({ "species": "flower", "x": 2.0, "z": 2.0 }))
        .await;
    let id = planted.json()["id"].as_u64().unwrap();

    app.post(format!("/api/plants/{id}/water"))
        .token(&waterer)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({ "id": id, "stage": 0, "planted_by": "Lore" }));
}

#[laravel::test]
async fn plants_near_a_released_bee_grow_half_again_as_fast(app: Application) {
    app.freeze_second();
    let token = guest_token(&app, "Lore").await;
    let plant = |x: f64| {
        app.post("/api/plants")
            .token(&token)
            .json(json!({ "species": "flower", "x": x, "z": 0.0 }))
    };
    let buzzed = plant(1.0).await.json()["id"].as_u64().unwrap();
    let quiet = plant(10.0).await.json()["id"].as_u64().unwrap();
    let tree = app
        .post("/api/plants")
        .token(&token)
        .json(json!({ "species": "tree", "x": 2.0, "z": 3.0 }))
        .await
        .json()["id"]
        .as_u64()
        .unwrap();

    // Two bees on one plant buzz no faster than one.
    for _ in 0..2 {
        app.post("/api/bugs")
            .token(&token)
            .json(json!({ "species": "bee", "x": 2.0, "z": 2.0 }))
            .await
            .assert_created();
    }

    app.travel(80.seconds());

    app.get("/api/world").token(&token).await.assert_json(json!({
        "plants": [
            { "id": buzzed, "stage": 1, "stage_progress": 0.0 },
            { "id": quiet, "stage": 0 },
        ],
    }));

    // The buzz lasts ten minutes: 900 s of growth plus half of 600 is halfway through a tree's second stage.
    app.travel(820.seconds());

    app.get("/api/world").token(&token).await.assert_json(json!({
        "plants": [{}, {}, { "id": tree, "stage": 1, "stage_progress": 0.5 }],
    }));
}
