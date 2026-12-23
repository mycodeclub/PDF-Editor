import { History } from './history';

describe('History', () => {
  let h: History<number>;
  beforeEach(() => {
    h = new History(0);
  });

  it('undoes and redoes', () => {
    h.push(1);
    h.push(2);
    h.undo();
    expect(h.value()).toBe(1);
    h.redo();
    expect(h.value()).toBe(2);
    expect(h.canRedo()).toBeFalse();
  });
  it('treats a run of typing as one step', () => {
    h.push(1, 'line');
    h.push(2, 'line');
    h.push(3, 'line');
    h.undo();
    expect(h.value()).toBe(0);
  });
  it('starts a new step after the run is settled', () => {
    h.push(1, 'line');
    h.settle();
    h.push(2, 'line');
    h.undo();
    expect(h.value()).toBe(1);
  });
  it('drops the redo steps after a new change', () => {
    h.push(1);
    h.undo();
    h.push(5);
    expect(h.canRedo()).toBeFalse();
  });
  it('ignores undo when there is nothing to undo', () => {
    h.undo();
    expect(h.value()).toBe(0);
  });
});
