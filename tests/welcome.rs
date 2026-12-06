use laravel::testing::prelude::*;

#[laravel::test]
async fn the_welcome_route_renders_the_world(app: Application) {
    app.get("/")
        .await
        .assert_ok()
        .assert_see_html(r#"id="world""#)
        .assert_see("Growing the world")
        .assert_dont_see_html("data-page");
}
