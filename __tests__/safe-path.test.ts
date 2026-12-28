import path from 'path'
import { resolveFileInDir } from '@/lib/safe-path'

const base = path.join(process.cwd(), 'public', 'uploads', 'belgeler')

describe('resolveFileInDir', () => {
  it('klasördeki normal ve Türkçe adları kabul eder', () => {
    for (const name of ['sozlesme_a_2025-10-01.pdf', 'şöför belgesi.pdf', 'a..b.pdf']) {
      expect(resolveFileInDir(base, name)).toBe(path.join(base, name))
    }
  })

  it('klasör dışını gösteren veya geçersiz adları reddeder', () => {
    const names = ['', '.', '..', '../x', '../../package.json', '/etc/hosts', 'alt/x.pdf', '..\\x', 'x\0.pdf', null, undefined, 5]
    for (const name of names) {
      expect(resolveFileInDir(base, name)).toBeNull()
    }
  })
})
