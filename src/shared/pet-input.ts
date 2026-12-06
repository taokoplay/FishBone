export const petDragThresholdDip = 5

export type PetDragPhase = 'press' | 'move' | 'end'

export interface PetInput {
  setHit(hit: boolean): void
  drag(phase: PetDragPhase, x: number, y: number): void
  openMain(): void
  onPointer(handler: (point: { x: number; y: number }) => void): () => void
}
