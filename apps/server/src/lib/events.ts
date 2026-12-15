import { EventEmitter } from 'node:events';
import type { RealtimeEvent } from '@runbook/contract';

/**
 * In-process event bus (spec 5.1). v1 is single-instance by design: events do not
 * cross process boundaries.
 */
export class EventBus {
  private emitter = new EventEmitter();
  constructor() {
    this.emitter.setMaxListeners(0);
  }
  publish(event: RealtimeEvent): void {
    this.emitter.emit('event', event);
  }
  subscribe(fn: (e: RealtimeEvent) => void): () => void {
    this.emitter.on('event', fn);
    return () => this.emitter.off('event', fn);
  }
}
