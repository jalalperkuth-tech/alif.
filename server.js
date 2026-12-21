
"use strict";

require("dotenv").config();

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { MongoClient } = require("mongodb");

const root = __dirname;
const dataDirectory = path.join(root, "data");
const databasePath = path.join(dataDirectory, "academy-database.json");

const port = Number(process.env.PORT) || 8000;
const host = "127.0.0.1";

const mongoUri = process.env.MONGODB_URI;

if (!mongoUri) {
  console.error("MONGODB_URI is missing from your .env file.");
  process.exit(1);
}

const client = new MongoClient(mongoUri);

let collection;
let databaseWriteQueue = Promise.resolve();

async function readLocalDatabase() {
  try {
    return JSON.parse(
      await fs.readFile(databasePath, "utf8")
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function validateDatabase(database) {
  if (
    !database ||
    !Array.isArray(database.students) ||
    !Array.isArray(database.courses)
  ) {
    throw new Error(
      "Database must contain students and courses arrays."
    );
  }
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8"
  });
  response.end(JSON.stringify(value));
}

async function readRequestJson(request) {
  const chunks = [];
  let length = 0;

  for await (const chunk of request) {
    length += chunk.length;

    if (length > 10 * 1024 * 1024) {
      throw new Error("Request body too large.");
    }

    chunks.push(chunk);
  }

  return JSON.parse(
    Buffer.concat(chunks).toString("utf8")
  );
}

async function getDatabase() {
  const document = await collection.findOne({
    _id: "academy"
  });

  return document ? document.payload : null;
}

async function saveDatabase(database) {
  validateDatabase(database);

  await collection.updateOne(
    { _id: "academy" },
    {
      $set: {
        payload: database,
        updatedAt: new Date()
      }
    },
    { upsert: true }
  );
}

async function initializeDatabase() {
  let database = await getDatabase();

  if (!database) {
    const localDatabase = await readLocalDatabase();

    if (localDatabase) {
      validateDatabase(localDatabase);
      await saveDatabase(localDatabase);

      console.log(
        "Imported academy-database.json into MongoDB Atlas."
      );
    }
  } else {
    console.log("MongoDB already contains academy data.");
  }
}

const server = http.createServer(async (request, response) => {
  const pathname = new URL(
    request.url,
    `http://${request.headers.host}`
  ).pathname;

  try {
    if (
      pathname === "/api/database" &&
      request.method === "GET"
    ) {
      const database = await getDatabase();

      if (!database) {
        return sendJson(response, 404, {
          error: "Database has not been initialized."
        });
      }

      return sendJson(response, 200, database);
    }

    if (
      pathname === "/api/bootstrap" &&
      request.method === "POST"
    ) {
      const seedDatabase = await readRequestJson(request);
      validateDatabase(seedDatabase);

      databaseWriteQueue = databaseWriteQueue.then(async () => {
        let database = await getDatabase();

        if (!database) {
          await saveDatabase(seedDatabase);
          database = await getDatabase();
        }

        return database;
      });

      const database = await databaseWriteQueue;

      return sendJson(response, 200, database);
    }

    if (
      pathname === "/api/database" &&
      request.method === "PUT"
    ) {
      const database = await readRequestJson(request);
      validateDatabase(database);

      databaseWriteQueue = databaseWriteQueue.then(
        () => saveDatabase(database)
      );

      await databaseWriteQueue;

      return sendJson(response, 200, {
        saved: true
      });
    }

    if (request.method === "GET") {
      const fileName =
        pathname === "/" ||
        pathname === "/alif-adminstrative.html"
          ? "alif-adminstrative.html"
          : pathname === "/alif-student.html"
            ? "alif-student.html"
            : null;

      if (fileName) {
        const content = await fs.readFile(
          path.join(root, fileName)
        );

        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8"
        });

        return response.end(content);
      }
    }

    return sendJson(response, 404, {
      error: "Not found."
    });

  } catch (error) {
    console.error(error);

    return sendJson(response, 500, {
      error: "Server error."
    });
  }
});

async function startServer() {
  try {
    await client.connect();

    const database = client.db("alifacademy");

    collection = database.collection("academy_state");

    console.log("Connected to MongoDB Atlas!");

    await initializeDatabase();

    server.listen(port, host, () => {
      console.log(
        `ALIF Academy server running at http://localhost:${port}/`
      );
      console.log(
        `Admin: http://localhost:${port}/alif-adminstrative.html`
      );
      console.log(
        `Student: http://localhost:${port}/alif-student.html`
      );
      console.log("Press Ctrl+C to stop.");
    });

  } catch (error) {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  }
}

startServer();

process.on("SIGINT", async () => {
  await client.close();
  process.exit(0);
});
