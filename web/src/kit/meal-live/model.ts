import type { ReactNode } from 'react'
import type { LivePhoto } from '../live'

export interface PhotoKey {
  scope: 'meal' | `review:${string}`
  id: string
}

/** View data only. Keep the original meal record and all mutations in the page. */
export interface MealShot extends LivePhoto, PhotoKey {
  thumb?: string
  author: string
  avatar?: string
  time: string
  votes: number
  voterStack?: ReactNode
  canDelete: boolean
}

export function photoKey({ scope, id }: PhotoKey): PhotoKey {
  return { scope, id }
}

export function samePhoto(a: PhotoKey, b: PhotoKey | null) {
  return a.scope === b?.scope && a.id === b.id
}

export function identity({ scope, id }: PhotoKey) {
  return JSON.stringify([scope, id])
}

export function hasMotion(photo: LivePhoto) {
  return (!photo.status || photo.status === 'ready') && !!(photo.video || photo.fallbackMp4)
}

export function voteCount(en: boolean, votes: number) {
  return en ? votes + (votes === 1 ? ' vote' : ' votes') : votes + ' 票'
}
