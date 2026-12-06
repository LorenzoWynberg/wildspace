use app::models::Guest;
use laravel::testing::prelude::*;

#[laravel::test]
async fn guests_join_with_a_trimmed_name_and_get_their_token_once(app: Application) {
    let response = app.post("/api/guests").json(json!({ "name": "  Lore  " })).await;

    response
        .assert_created()
        .assert_json_path("guest.name", "Lore")
        .assert_json_missing_path("guest.token_hash");

    let token = response.json()["token"].as_str().unwrap().to_owned();
    assert_eq!(token.len(), 40);

    app.assert_database_has(
        "guests",
        json!({ "name": "Lore", "token_hash": Guest::hash_token(&token) }),
    )
    .await;
    app.assert_database_missing("guests", json!({ "token_hash": token }))
        .await;
}

#[laravel::test]
async fn guests_need_a_name_of_1_to_24_characters(app: Application) {
    for name in ["   ", &"a".repeat(25)] {
        app.post("/api/guests")
            .json(json!({ "name": name }))
            .await
            .assert_unprocessable()
            .assert_invalid(&["name"]);
    }

    app.assert_database_count("guests", 0).await;
}
