# The server image for both Render services: the app, and Reverb with `reverb:start`. The frontend is
# built and served by Vercel, so the image holds no assets.

FROM rust:1.100-slim-trixie AS build
WORKDIR /app
# The checkout's .cargo/config.toml points the build at a cache outside the project.
ENV CARGO_BUILD_BUILD_DIR=/app/target

# Dependencies first, against stub sources, so a code change reuses this layer.
COPY Cargo.toml Cargo.lock build.rs ./
RUN mkdir -p src database/migrations database/schema \
    && echo 'fn main() {}' > src/main.rs \
    && touch src/lib.rs \
    && cargo build --release --locked \
    && rm -rf src

COPY src src
COPY database database
# Cargo skips sources older than the stub build it cached, so mark the real ones as new.
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

FROM debian:trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home --home-dir /app wildspace
WORKDIR /app

COPY --from=build /app/target/release/wildspace ./wildspace
COPY public public
COPY resources/views resources/views
RUN mkdir -p storage && chown -R wildspace storage
USER wildspace

# Off Laravel Cloud the server reads SERVER_PORT rather than PORT; 10000 is Render's default PORT.
ENV SERVER_HOST=0.0.0.0 \
    SERVER_PORT=10000 \
    REVERB_SERVER_HOST=0.0.0.0 \
    REVERB_SERVER_PORT=10000
EXPOSE 10000

CMD ["sh", "-c", "./wildspace migrate --force && exec ./wildspace"]
