use laravel::testing::prelude::*;

const VISITOR: &str = "203.0.113.7, 10.0.4.2";

#[laravel::test]
async fn the_api_turns_a_client_away_after_120_requests_a_minute(app: Application) {
    for _ in 0..120 {
        app.get("/api/version").await.assert_ok();
    }

    app.get("/api/version").await.assert_status(429);
}

#[laravel::test]
async fn visitors_behind_the_proxies_are_counted_apart(app: Application) {
    for _ in 0..120 {
        app.get("/api/version")
            .header("x-forwarded-for", VISITOR)
            .await
            .assert_ok();
    }

    app.get("/api/version")
        .header("x-forwarded-for", VISITOR)
        .await
        .assert_status(429);

    app.get("/api/version")
        .header("x-forwarded-for", "198.51.100.9, 10.0.4.2")
        .await
        .assert_ok();
}
