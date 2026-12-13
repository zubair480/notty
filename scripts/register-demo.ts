// Fills ParaBank's demo registration form in the open login session with fake data.
// Leaves both password fields empty: type those yourself in the live view, then click Register.
import fs from "node:fs";
import { NotteClient } from "notte-sdk";

const db = JSON.parse(fs.readFileSync(".data/db.json", "utf8"));
const sessionId: string | undefined = process.argv[2] ?? db.sites?.[0]?.loginSessionId ?? db.sites?.[0]?.sessionId;
if (!sessionId) throw new Error("No open login session. Click 'Open the site and log in' first.");

const n = new NotteClient({ apiKey: process.env.NOTTE_API_KEY! });
const username = "notty" + Math.floor(Math.random() * 1e6);
const fields: Record<string, string> = {
  "customer.firstName": "Notty", "customer.lastName": "Demo",
  "customer.address.street": "1 Demo Street", "customer.address.city": "San Francisco",
  "customer.address.state": "CA", "customer.address.zipCode": "94105",
  "customer.phoneNumber": "5550100", "customer.ssn": "123",
  "customer.username": username,
};
await n.sessions.execute(sessionId, { type: "goto", url: "https://parabank.parasoft.com/parabank/register.htm" } as never);
for (const [id, value] of Object.entries(fields)) {
  await n.sessions.execute(sessionId, { type: "fill", selector: `[id="${id}"]`, value } as never);
}
console.log("Filled. Username:", username);
