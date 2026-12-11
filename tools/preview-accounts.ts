// Local preview only: actual account routes with an in-memory database and mocked WhatsApp operations.
import express from "express";
import { resolve } from "node:path";
import { buildTrovenAccountsRouter } from "../backend/src/api/routes/troven-accounts.router";
import { TrovenAccounts } from "../backend/src/troven/accounts";
import { accountTestDb } from "../backend/test/troven/account-fixture";

const app = express();
const business = express.Router();
business.use(async (req, res, next) => {
  try {
    const response = await fetch("http://127.0.0.1:4187" + req.url, {
      method: req.method,
      headers: { apikey: "troven-preview", "Content-Type": "application/json" },
      body: ["GET", "HEAD"].includes(req.method)
        ? undefined
        : JSON.stringify(req.body),
    });
    res
      .status(response.status)
      .type("json")
      .send(await response.text());
  } catch (error) {
    next(error);
  }
});
app.use(
  "/console",
  buildTrovenAccountsRouter({
    accounts: new TrovenAccounts(accountTestDb().db),
    apiKey: "troven-preview",
    serverUrl: "http://127.0.0.1:4188",
    businessRouter: business,
  }),
);
app.use("/manager", express.static(resolve("console")));
app.get("/", (_req, res) => res.redirect("/manager/"));
app.listen(4188, "127.0.0.1", () =>
  console.log(
    "Local account preview http://127.0.0.1:4188/manager/; mock data only; setup key troven-preview.",
  ),
);
