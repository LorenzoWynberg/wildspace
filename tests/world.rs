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
async fn the_world_snapshot_lists_every_plant(app: Application) {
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

    let stage = |path: &'static str| {
        let app = &app;
        let token = &token;
        async move { app.get("/api/world").token(token).await.json()["plants"][0][path].clone() }
    };

    assert_eq!(stage("stage").await, json!(0));
    assert_eq!(stage("stage_progress").await, json!(0.0));

    app.travel(1.minute());
    assert_eq!(stage("stage").await, json!(0));
    assert_eq!(stage("stage_progress").await, json!(0.5));

    app.travel(1.minute());
    assert_eq!(stage("stage").await, json!(1));

    app.travel(5.minutes());
    assert_eq!(stage("stage").await, json!(2));
    assert_eq!(stage("stage_progress").await, json!(1.0));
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
async fn world_watering_again_keeps_the_boost_already_earned(app: Application) {
    app.freeze_second();
    let token = guest_token(&app, "Lore").await;
    let tree = plant(&app, &token, "tree", 1.0).await;

    water(&app, &token, tree).await;
    app.travel(20.minutes());
    water(&app, &token, tree).await;
    app.travel(5.minutes());

    // 25 minutes planted, plus 10 boosted minutes from the first watering and 5 from the second,
    // is 40 minutes: past the 5 and 30 minute stages, 5 minutes into the third...
    app.get("/api/world").token(&token).await.assert_json(json!({
        "plants": [{ "id": tree, "stage": 2, "stage_progress": 300.0 / 7200.0 }],
    }));
}
