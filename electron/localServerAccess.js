const crypto = require("crypto");

const MIN_PORT = 49152;
const MAX_PORT = 65535;

// A fixed port with no key lets any local process or web page read the model
// or burn its CPU. The key goes to llama-server in LLAMA_API_KEY, not argv,
// so `ps` can't show it. shortcut: the port is random, not probed free; a
// collision shows as a failed server and clears on the next launch.
function newLocalServerAccess(random = crypto.randomInt) {
  return {
    port: random(MIN_PORT, MAX_PORT + 1),
    apiKey: crypto.randomBytes(24).toString("hex"),
  };
}

module.exports = { newLocalServerAccess, MIN_PORT, MAX_PORT };
