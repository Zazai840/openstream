const test = require("node:test");
const assert = require("node:assert/strict");
const { wordErrors } = require("./wer");

test("a perfect transcript has no errors, whatever its case and punctuation", () => {
  assert.deepEqual(wordErrors("go do you hear", "Go. Do you hear?"), { errors: 0, referenceWords: 4 });
});

test("a substitution, a deletion and an insertion each count once", () => {
  assert.equal(wordErrors("merge the pull request", "surge the pull request").errors, 1);
  assert.equal(wordErrors("merge the pull request", "merge the request").errors, 1);
  assert.equal(wordErrors("merge the pull request", "merge the big pull request").errors, 1);
});

test("an empty transcript misses every reference word", () => {
  assert.deepEqual(wordErrors("tom nodded unhappily", ""), { errors: 3, referenceWords: 3 });
});
