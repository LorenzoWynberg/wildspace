use laravel::prelude::*;
use laravel::view::View;

/// The valley: a canvas the world client mounts into, with no Inertia page around it.
pub async fn show() -> View {
    view("world", ())
}
