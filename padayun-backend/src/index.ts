import express from "express";
import healthRouter from "./routes/health.js";

const app = express();

app.use(express.json());
app.use(healthRouter);


app.listen(3000, () => {
  console.log("Server is running on port 3000");
});
