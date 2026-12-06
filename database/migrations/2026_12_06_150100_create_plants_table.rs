use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("plants", |table| {
            table.id();
            table.foreign_id("guest_id").constrained().cascade_on_delete();
            table.string("species").length(32);
            table.double("x");
            table.double("z");
            table.timestamp("watered_at").nullable();
            table.big_integer("growth_bonus_seconds").default(0);
            table.timestamps();

            table.index(["x", "z"]);
        })
        .await
}
