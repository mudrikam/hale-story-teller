// Short self-introduction samples for the voice test button in Settings.
// Warm, human, zero technical wording - each voice gets a different line via a
// stable hash so repeated tests of the same voice stay consistent.

const SAMPLES = [
  "Hai! Aku suara yang akan menemanimu di setiap halaman. Mau mulai dari cerita mana?",
  "Psst... duduk yang nyaman. Aku yang akan membacakan ceritamu hari ini.",
  "Setiap cerita butuh suara. Untuk naskahmu, biar aku yang bicara.",
  "Halo! Satu halaman terbuka, satu dunia menunggu. Aku sudah siap.",
  "Aku suara di balik halaman-halamu. Rahasia, petualangan, semuanya lewat aku.",
  "Malam ini ada cerita yang menunggu. Tenang, aku bacakan sampai halaman terakhir.",
  "Izinkan aku jadi suara untuk tokoh-tokohmu. Kita mulai kapan pun kamu siap.",
  "Dari halaman pertama sampai titik terakhir, aku yang menemanimu mendengarkan.",
  "Cerita terbaik dimulai dengan suara yang tepat. Semoga aku pilihan yang pas!",
  "Tarik napas, buka halamannya. Aku sudah siap membacakan semuanya untukmu.",
]

/** Stable pick: same voice always gets the same sample line. */
export function sampleForVoice(voice: string): string {
  let h = 0
  for (let i = 0; i < voice.length; i++) h = (h * 31 + voice.charCodeAt(i)) >>> 0
  return SAMPLES[h % SAMPLES.length]
}
