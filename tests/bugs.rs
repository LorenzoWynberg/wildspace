use laravel::rate_limit::TooManyAttempts;
use laravel::testing::prelude::*;

async fn guest_token(app: &Application, name: &str) -> String {
    let response = app.post("/api/guests").json(json!({ "name": name })).await;

    response.json()["token"].as_str().unwrap().to_owned()
}

#[laravel::test]
async fn bugs_need_a_guest_token(app: Application) {
    app.post("/api/bugs")
        .json(json!({ "species": "bee", "x": 1.0, "z": 1.0 }))
        .await
        .assert_unauthorized();

    app.assert_database_count("bugs", 0).await;
}

#[laravel::test]
async fn bugs_are_released_by_the_guest_holding_the_token(app: Application) {
    let token = guest_token(&app, "Lore").await;

    let response = app
        .post("/api/bugs")
        .token(&token)
        .json(json!({ "species": "glow", "x": -3.0, "z": 4.5 }))
        .await;

    response.assert_created().assert_json(json!({
        "species": "glow",
        "x": -3.0,
        "z": 4.5,
        "released_by": "Lore",
    }));

    let id = response.json()["id"].as_u64().unwrap();
    app.assert_database_has("bugs", json!({ "id": id, "species": "glow", "x": -3.0, "z": 4.5 }))
        .await;
}

#[laravel::test]
async fn bugs_are_let_go_inside_the_valley(app: Application) {
    let token = guest_token(&app, "Lore").await;

    app.post("/api/bugs")
        .token(&token)
        .json(json!({ "species": "butterfly", "x": 20.0, "z": 20.0 }))
        .await
        .assert_unprocessable()
        .assert_invalid(&["x", "z"]);

    app.assert_database_count("bugs", 0).await;
}

#[laravel::test]
async fn bugs_only_come_in_known_species(app: Application) {
    let token = guest_token(&app, "Lore").await;

    app.post("/api/bugs")
        .token(&token)
        .json(json!({ "species": "beetle", "x": 1.0, "z": 1.0 }))
        .await
        .assert_unprocessable()
        .assert_invalid(&["species"]);
}

#[laravel::test]
async fn each_guest_releases_about_three_bugs_a_minute(app: Application) {
    app.freeze_second();
    let lore = guest_token(&app, "Lore").await;
    let ozner = guest_token(&app, "Ozner").await;
    let release = |token: &str| {
        app.post("/api/bugs")
            .token(token)
            .json(json!({ "species": "bee", "x": 1.0, "z": 1.0 }))
    };

    for _ in 0..3 {
        release(&lore).await.assert_created();
    }
    release(&lore)
        .await
        .assert_status(429)
        .assert_error::<TooManyAttempts>();
    release(&ozner).await.assert_created();

    app.travel(20.seconds());
    release(&lore).await.assert_created();

    app.assert_database_count("bugs", 5).await;
}
