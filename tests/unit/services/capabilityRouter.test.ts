/**
 * CapabilityRouter 单元测试
 * 测试能力路由元数据和 provider 路由逻辑
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { CapabilityRouter, type Capability } from '@/services/lsp/CapabilityRouter'

describe('CapabilityRouter', () => {
  let router: CapabilityRouter

  beforeEach(() => {
    router = new CapabilityRouter()
  })

  describe('daemon-only mode (no hybrid languages)', () => {
    it('should route all capabilities to daemon', () => {
      const caps: Capability[] = [
        'completions', 'diagnostics', 'hover', 'definition',
        'references', 'rename', 'signatureHelp', 'codeActions',
        'refactoring', 'callHierarchy', 'impactAnalysis'
      ]

      for (const cap of caps) {
        const route = router.getRoute('python', cap)
        expect(route.primary).toBe('daemon')
        expect(route.fallback).toBeNull()
      }
    })

    it('should report no LSP for any language', () => {
      expect(router.hasLSP('python')).toBe(false)
      expect(router.hasLSP('rust')).toBe(false)
    })

    it('should return all capabilities as daemon capabilities', () => {
      const caps = router.getDaemonCapabilities('python')
      expect(caps).toContain('completions')
      expect(caps).toContain('diagnostics')
      expect(caps).toContain('impactAnalysis')
      expect(caps.length).toBe(11)
    })

    it('should return no LSP capabilities', () => {
      expect(router.getLSPCapabilities('python')).toEqual([])
    })
  })

  describe('hybrid mode (with LSP)', () => {
    beforeEach(() => {
      router.addHybridLanguage('rust')
    })

    it('should route basic capabilities to LSP with daemon fallback', () => {
      const lspPrimary: Capability[] = [
        'completions', 'diagnostics', 'hover', 'definition',
        'references', 'rename', 'signatureHelp', 'codeActions'
      ]

      for (const cap of lspPrimary) {
        const route = router.getRoute('rust', cap)
        expect(route.primary).toBe('lsp')
        expect(route.fallback).toBe('daemon')
      }
    })

    it('should route refactoring and callHierarchy to daemon with LSP fallback', () => {
      const daemonPrimary: Capability[] = ['refactoring', 'callHierarchy']

      for (const cap of daemonPrimary) {
        const route = router.getRoute('rust', cap)
        expect(route.primary).toBe('daemon')
        expect(route.fallback).toBe('lsp')
      }
    })

    it('should route impactAnalysis to daemon only', () => {
      const route = router.getRoute('rust', 'impactAnalysis')
      expect(route.primary).toBe('daemon')
      expect(route.fallback).toBeNull()
    })

    it('should report LSP presence for hybrid language', () => {
      expect(router.hasLSP('rust')).toBe(true)
      expect(router.hasLSP('python')).toBe(false)
    })

    it('should still route non-hybrid languages to daemon only', () => {
      const route = router.getRoute('python', 'completions')
      expect(route.primary).toBe('daemon')
      expect(route.fallback).toBeNull()
    })

    it('should list LSP capabilities for hybrid language', () => {
      const lspCaps = router.getLSPCapabilities('rust')
      expect(lspCaps).toContain('completions')
      expect(lspCaps).toContain('diagnostics')
      expect(lspCaps).not.toContain('refactoring')
      expect(lspCaps).not.toContain('impactAnalysis')
    })

    it('should list daemon capabilities for hybrid language', () => {
      const daemonCaps = router.getDaemonCapabilities('rust')
      expect(daemonCaps).toContain('refactoring')
      expect(daemonCaps).toContain('callHierarchy')
      expect(daemonCaps).toContain('impactAnalysis')
      expect(daemonCaps).not.toContain('completions')
    })
  })

  describe('addHybridLanguage / removeHybridLanguage', () => {
    it('should toggle LSP status for a language', () => {
      expect(router.hasLSP('go')).toBe(false)

      router.addHybridLanguage('go')
      expect(router.hasLSP('go')).toBe(true)

      router.removeHybridLanguage('go')
      expect(router.hasLSP('go')).toBe(false)
    })

    it('should handle multiple languages independently', () => {
      router.addHybridLanguage('rust')
      router.addHybridLanguage('python')

      expect(router.hasLSP('rust')).toBe(true)
      expect(router.hasLSP('python')).toBe(true)

      router.removeHybridLanguage('rust')
      expect(router.hasLSP('rust')).toBe(false)
      expect(router.hasLSP('python')).toBe(true)
    })

    it('should be idempotent', () => {
      router.addHybridLanguage('rust')
      router.addHybridLanguage('rust')
      expect(router.hasLSP('rust')).toBe(true)

      router.removeHybridLanguage('rust')
      expect(router.hasLSP('rust')).toBe(false)

      router.removeHybridLanguage('rust')
      expect(router.hasLSP('rust')).toBe(false)
    })
  })

  describe('routing consistency', () => {
    it('after removing hybrid language, routes should revert to daemon-only', () => {
      router.addHybridLanguage('rust')
      expect(router.getRoute('rust', 'completions').primary).toBe('lsp')

      router.removeHybridLanguage('rust')
      expect(router.getRoute('rust', 'completions').primary).toBe('daemon')
      expect(router.getRoute('rust', 'completions').fallback).toBeNull()
    })
  })
})
