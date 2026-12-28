import path from 'path'

/**
 * Kullanıcıdan gelen dosya adını verilen klasörün içinde bir yola çevirir.
 * Ad, klasörün doğrudan içindeki bir dosyayı göstermiyorsa null döner.
 * Ad son halinde (URL çözümlemesi yapıldıktan sonra) verilmelidir.
 */
export function resolveFileInDir(baseDir: string, filename: unknown): string | null {
  if (typeof filename !== 'string' || !filename || /[/\\\0]/.test(filename)) {
    return null
  }

  const base = path.resolve(baseDir)
  const resolved = path.resolve(base, filename)
  return path.dirname(resolved) === base && resolved !== base ? resolved : null
}
