import { describe, expect, it } from 'vitest'
import { isAllowedRequest } from './navigation.js'

describe('isAllowedRequest', () => {
  it('reaches the apps’ local ports, whatever the loopback name', () => {
    expect(isAllowedRequest('http://localhost:5173/', 3000)).toBe(true)
    expect(isAllowedRequest('http://127.0.0.1:8000/api/items?x=1', 3000)).toBe(true)
    expect(isAllowedRequest('http://[::1]:5173/', 3000)).toBe(true)
    expect(isAllowedRequest('http://localhost/', 3000)).toBe(true)
  })

  it('refuses Kanbrigade’s port', () => {
    expect(isAllowedRequest('http://localhost:3000/api/settings', 3000)).toBe(false)
    expect(isAllowedRequest('http://127.0.0.1:3000/mcp/x', 3000)).toBe(false)
    expect(isAllowedRequest('http://0.0.0.0:3000/', 3000)).toBe(false)
    expect(isAllowedRequest('http://localhost/', 80)).toBe(false)
  })

  it('refuses private addresses and container names', () => {
    expect(isAllowedRequest('http://192.168.1.10/', 3000)).toBe(false)
    expect(isAllowedRequest('http://10.0.0.2:8080/', 3000)).toBe(false)
    expect(isAllowedRequest('http://172.18.0.5/', 3000)).toBe(false)
    expect(isAllowedRequest('http://169.254.169.254/latest/meta-data', 3000)).toBe(false)
    expect(isAllowedRequest('http://[fd00::1]/', 3000)).toBe(false)
    expect(isAllowedRequest('http://[::ffff:10.0.0.1]/', 3000)).toBe(false)
    expect(isAllowedRequest('http://socket-proxy:2375/containers/json', 3000)).toBe(false)
    expect(isAllowedRequest('http://printer.local/', 3000)).toBe(false)
  })

  it('reaches public sites, and refuses other protocols', () => {
    expect(isAllowedRequest('https://accounts.google.com/o/oauth2', 3000)).toBe(true)
    expect(isAllowedRequest('https://8.8.8.8/', 3000)).toBe(true)
    expect(isAllowedRequest('about:blank', 3000)).toBe(true)
    expect(isAllowedRequest('file:///data/home/.ssh/id_ed25519', 3000)).toBe(false)
    expect(isAllowedRequest('chrome://settings', 3000)).toBe(false)
    expect(isAllowedRequest('pas une url', 3000)).toBe(false)
  })
})
