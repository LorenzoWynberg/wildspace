use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("guests", |table| {
            table.id();
            table.string("name").length(24);
            table.string("token_hash").length(64).unique();
            table.timestamps();
        })
        .await
}
