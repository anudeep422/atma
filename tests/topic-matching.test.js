import test from "node:test";
import assert from "node:assert/strict";
import { matchTopics, recommendations, isStrongMatch } from "../topics.js";

test("repeated mistakes map to habit-change guidance", () => {
  const matches = matchTopics("Why do I understand what is right, but keep repeating the same mistakes?");
  assert.equal(matches[0]?.id, "habits");
  assert.ok(isStrongMatch(matches));
  assert.ok(recommendations(matches).verses.includes("gita-6.35"));
});

test("anger question maps to anger", () => {
  const matches = matchTopics("I get angry very quickly and regret shouting at people I love.");
  assert.equal(matches[0]?.id, "anger");
});

test("debt and money anxiety map to the specific debt topic", () => {
  const matches = matchTopics("I am struggling with debt, worry about money and feel I am falling behind financially.");
  assert.equal(matches[0]?.id, "debt-pressure");
  assert.ok(isStrongMatch(matches));
});

test("relationship expectations map ahead of generic love or success topics", () => {
  const matches = matchTopics("I expect people to understand my feelings and treat me the way I treat them. How can I love without becoming emotionally dependent on their behaviour?");
  assert.equal(matches[0]?.id, "relationship-expectations");
  assert.ok(isStrongMatch(matches));
  const verses = recommendations(matches).verses;
  assert.ok(verses.includes("gita-12.13"));
  assert.ok(verses.includes("gita-6.32"));
});

test("unmatched question does not receive a forced topic", () => {
  assert.deepEqual(matchTopics("What is the capital of France?"), []);
});
