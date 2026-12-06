use laravel::foundation::ApplicationBuilder;
use laravel::http::middleware::Throttle;
use laravel::{Application, inertia, model};

use crate::http::middleware::{HandleInertiaRequests, example_middleware};
use crate::models::User;
use crate::routes;

laravel::db::migrations!(fn migrations = "database/migrations");

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(migrations())
        .with_schema(laravel::db::schema!("database/schema"))
        .with_auth(|auth, _| {
            auth.session::<model::Users<User>>();
        })
        .with_routing(|routing, _| {
            routing
                .web(routes::web::routes)
                .api(routes::api::routes)
                .routes(routes::channels::routes)
                .health("/up");
        })
        .with_middleware(|middleware, _| {
            // Vercel overwrites X-Forwarded-For with the visitor's address, and Render's proxy adds
            // Vercel's egress after it. Neither hop has addresses we can list, so every hop is trusted
            // and the client is the first entry, the one Vercel wrote. A caller that skips Vercel can
            // forge that entry, to dodge the throttle or spend another visitor's quota.
            middleware
                .trust_proxies(["0.0.0.0/0", "::/0"])
                // Previews and Render's own host, as well as the production alias; the app builds no
                // absolute URLs, so the check only has to keep unrelated hosts out...
                .trust_hosts(["*.vercel.app", "*.onrender.com"])
                .web(|web| {
                    web.append(inertia::middleware(HandleInertiaRequests))
                        .append(example_middleware);
                })
                .api(|api| {
                    api.append(Throttle::per_minute(120));
                });
        })
}

pub fn create() -> Application {
    configure().create()
}
