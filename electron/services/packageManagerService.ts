/**
 * Package Manager Service
 * Provides npm/yarn dependency analysis: audit, outdated check, and update.
 */

import { ipcMain } from 'electron'
import { exec } from 'child_process'
import { promisify } from 'util'
import * as fs from 'fs/promises'
import * as path from 'path'

const execAsync = promisify(exec)

/** Detect whether to use npm or yarn based on lock file presence */
async function detectPackageManager(projectRoot: string): Promise<'npm' | 'yarn'> {
  try {
    await fs.access(path.join(projectRoot, 'yarn.lock'))
    return 'yarn'
  } catch {
    return 'npm'
  }
}

/** Parse package.json to extract dependency list */
async function readPackageJson(projectRoot: string): Promise<{
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
} | null> {
  try {
    const raw = await fs.readFile(path.join(projectRoot, 'package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    return {
      dependencies: pkg.dependencies ?? {},
      devDependencies: pkg.devDependencies ?? {},
    }
  } catch {
    return null
  }
}

export interface DependencyInfo {
  name: string
  version: string
  latestVersion?: string
  license?: string
  isOutdated: boolean
  isDev: boolean
  vulnerabilities: VulnerabilityInfo[]
}

export interface VulnerabilityInfo {
  id: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  title: string
  fixedIn?: string
}

export function registerPackageManagerHandlers() {
  /** Scan dependencies: reads package.json, runs npm outdated + npm audit */
  ipcMain.handle('pkg:scanDependencies', async (_event, projectRoot: string) => {
    const pkg = await readPackageJson(projectRoot)
    if (!pkg) {
      throw new Error('package.json not found in ' + projectRoot)
    }

    const pm = await detectPackageManager(projectRoot)
    const allDeps: DependencyInfo[] = []

    // Build base list from package.json
    for (const [name, version] of Object.entries(pkg.dependencies)) {
      allDeps.push({ name, version, isOutdated: false, isDev: false, vulnerabilities: [] })
    }
    for (const [name, version] of Object.entries(pkg.devDependencies)) {
      allDeps.push({ name, version, isOutdated: false, isDev: true, vulnerabilities: [] })
    }

    // Run outdated check
    try {
      const outdatedCmd = pm === 'yarn'
        ? `yarn outdated --json`
        : `npm outdated --json`
      const { stdout } = await execAsync(outdatedCmd, { cwd: projectRoot })
      const outdated: Record<string, { current: string; latest: string }> = JSON.parse(stdout || '{}')
      for (const dep of allDeps) {
        if (outdated[dep.name]) {
          dep.isOutdated = true
          dep.latestVersion = outdated[dep.name].latest
        }
      }
    } catch (err: unknown) {
      // npm outdated exits with code 1 when packages are outdated — parse stdout anyway
      const stdout = (err as { stdout?: string }).stdout
      if (stdout) {
        try {
          const outdated: Record<string, { current: string; latest: string }> = JSON.parse(stdout)
          for (const dep of allDeps) {
            if (outdated[dep.name]) {
              dep.isOutdated = true
              dep.latestVersion = outdated[dep.name].latest
            }
          }
        } catch { /* ignore parse errors */ }
      }
    }

    // Run npm audit for vulnerability info
    try {
      const auditCmd = pm === 'yarn'
        ? `yarn audit --json`
        : `npm audit --json`
      const { stdout } = await execAsync(auditCmd, { cwd: projectRoot })
      const auditResult = JSON.parse(stdout || '{}')

      // npm audit format: { vulnerabilities: { <name>: { severity, via, fixAvailable } } }
      const vulns: Record<string, {
        severity: string
        via: Array<string | { title?: string; url?: string; cwe?: string[] }>
        fixAvailable: boolean | { name: string; version: string }
      }> = auditResult.vulnerabilities ?? {}

      for (const [pkgName, vuln] of Object.entries(vulns)) {
        const dep = allDeps.find(d => d.name === pkgName)
        if (!dep) continue

        const severity = vuln.severity as VulnerabilityInfo['severity']
        const fixedIn = typeof vuln.fixAvailable === 'object' ? vuln.fixAvailable.version : undefined

        // Extract advisory info from `via`
        for (const via of vuln.via) {
          if (typeof via === 'string') continue
          dep.vulnerabilities.push({
            id: (via.cwe?.[0] ?? pkgName),
            severity,
            title: via.title ?? 'Security vulnerability',
            fixedIn,
          })
        }

        // If no via details, add a generic entry
        if (dep.vulnerabilities.length === 0 && Object.keys(vuln).length > 0) {
          dep.vulnerabilities.push({
            id: pkgName,
            severity,
            title: 'Security vulnerability',
            fixedIn,
          })
        }
      }
    } catch (err: unknown) {
      // npm audit may exit non-zero if vulnerabilities found — parse stdout
      const stdout = (err as { stdout?: string }).stdout
      if (stdout) {
        try {
          const lines = stdout.split('\n').filter(Boolean)
          for (const line of lines) {
            try {
              const entry = JSON.parse(line)
              if (entry.type === 'auditAdvisory' && entry.data?.advisory) {
                const adv = entry.data.advisory
                const dep = allDeps.find(d => d.name === adv.module_name)
                if (dep) {
                  dep.vulnerabilities.push({
                    id: adv.cves?.[0] ?? String(adv.id),
                    severity: adv.severity as VulnerabilityInfo['severity'],
                    title: adv.title ?? 'Security vulnerability',
                    fixedIn: adv.patched_versions,
                  })
                }
              }
            } catch { /* skip non-JSON lines */ }
          }
        } catch { /* ignore */ }
      }
    }

    return allDeps
  })

  /** Update a single package to its latest version */
  ipcMain.handle('pkg:updateDependency', async (_event, projectRoot: string, packageName: string) => {
    const pm = await detectPackageManager(projectRoot)
    const cmd = pm === 'yarn'
      ? `yarn upgrade ${packageName}`
      : `npm update ${packageName}`
    await execAsync(cmd, { cwd: projectRoot })
  })

  /** Update all outdated packages */
  ipcMain.handle('pkg:updateAll', async (_event, projectRoot: string) => {
    const pm = await detectPackageManager(projectRoot)
    const cmd = pm === 'yarn' ? `yarn upgrade` : `npm update`
    await execAsync(cmd, { cwd: projectRoot })
  })
}
