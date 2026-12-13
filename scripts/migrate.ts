// nexxo-fp: 7cbf97ce
import { migrate, closeDb } from "../src/lib/db";
import { seedMerchants } from "../src/core/merchants";

await migrate();
await seedMerchants();
await closeDb();
console.log("schema + merchants ready");
