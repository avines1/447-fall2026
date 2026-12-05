/**
 * Inserts Andy as a test administrator so we can test the administrator functionality we add
 */
import { getSql } from "../../src/server/db";
import type { AppUser } from "../../src/server/auth";

const sql = getSql();
const new_users: AppUser[] = [
    { user_id: 0, name: "", email: "", is_invited: false, role: "admin", is_active: true }
];

try {
    await sql.begin(async (tx) => {
        for(const users of new_users) {
            await tx`
            INSERT INTO app_user (user_id, name, email, is_invited, role, is_active)
            VALUES (${users.user_id}, ${users.name}, ${users.email}, ${users.is_invited}, ${users.role}, ${users.is_active})
            ON CONFLICT (user_id) DO NOTHING`;
        }
    });
} finally {
    await sql.end();
}