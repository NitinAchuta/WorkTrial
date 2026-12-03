// Loaded before every test file: point the agent at the local fake app, never at a real target.
process.env.ERP_BASE_URL = "http://localhost:8099";
