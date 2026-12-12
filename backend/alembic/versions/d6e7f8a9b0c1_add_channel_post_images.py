"""Allow a raster image in a channel post."""

import sqlalchemy as sa
from alembic import op

revision = "d6e7f8a9b0c1"
down_revision = "c5d6e7f8a9b0"


def upgrade() -> None:
    op.add_column("channel_posts", sa.Column("image_data_url", sa.Text()))
    op.drop_constraint(
        "ck_channel_posts_non_blank_body", "channel_posts", type_="check"
    )
    op.create_check_constraint(
        "ck_channel_posts_body_or_image",
        "channel_posts",
        "length(trim(body)) > 0 OR image_data_url IS NOT NULL",
    )


def downgrade() -> None:
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM channel_posts WHERE image_data_url IS NOT NULL
            ) THEN
                RAISE EXCEPTION 'Cannot downgrade while channel posts contain images';
            END IF;
        END $$;
        """)
    op.drop_constraint("ck_channel_posts_body_or_image", "channel_posts", type_="check")
    op.create_check_constraint(
        "ck_channel_posts_non_blank_body", "channel_posts", "length(trim(body)) > 0"
    )
    op.drop_column("channel_posts", "image_data_url")
