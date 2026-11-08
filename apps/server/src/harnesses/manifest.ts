/** `package.json` of a harness's install folder: its packages, at their exact versions. */
export function harnessManifest(packages: string[]) {
  const dependencies = Object.fromEntries(
    packages.map((spec) => {
      const at = spec.lastIndexOf('@')
      if (at <= 0) throw new Error(`Version manquante dans ${spec}`)
      return [spec.slice(0, at), spec.slice(at + 1)]
    }),
  )
  return { name: 'kanbrigade-harness', private: true, dependencies }
}
