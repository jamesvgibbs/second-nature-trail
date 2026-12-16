import test from "node:test";
import assert from "node:assert/strict";
import {boardModel} from "../public/presentation-board.mjs";

test("lobby shows six recent avatars and aggregate readiness only", () => {
  const players = Array.from({length: 10}, (_, i) => ({
    id: i, name: "Guest " + i, character: 3, palette: 4, ready: true,
  }));
  const board = boardModel({event: {phase: "draft"}, players, lobby: {connected: 11, ready: 10}});
  assert.equal(board.connected, 11);
  assert.equal(board.ready, 10);
  assert.equal(board.arrivals.length, 6);
  assert.deepEqual(board.arrivals[0], {name: "Guest 9", character: 3, palette: 4});
});

test("break shows top five in server order separately from the current prize", () => {
  const standings = Array.from({length: 8}, (_, id) => ({id, score: 60 - id}));
  const awards = [{chapter: 0, playerId: "a"}, {chapter: 1, playerId: "b", metric: 52}];
  const event = {phase: "paused", pausedPhase: "brag", chapter: 1, awards};
  const view = {event, chapter: {title: "Filters"}, standings};
  assert.deepEqual(boardModel(view).rows, standings.slice(0,5));
  assert.equal(boardModel(view).winner, awards[1]);
  event.ranked = [true, false];
  assert.deepEqual(boardModel(view).rows, []);
  assert.equal(boardModel(view).winner, null);
});

test("award slides omit unawarded categories and stay off gameplay and finale screens", () => {
  const awards = [{category:"Unawarded", playerId:null}, {category:"Hero", playerId:"b", name:"Blair"}];
  for (const phase of ["closed","awards"])
    assert.deepEqual(boardModel({event:{phase, awards}}).awards, [awards[1]]);
  for (const phase of ["chapter","countdown","finale"])
    assert.equal(boardModel({event:{phase, awards}}), null);
});
