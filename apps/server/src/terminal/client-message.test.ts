import { describe, expect, it } from 'vitest'
import { parseClientMessage } from './client-message.js'

describe('parseClientMessage', () => {
  it('reads the input and resize messages', () => {
    expect(parseClientMessage('{"type":"input","data":"ls\\r"}')).toEqual({
      type: 'input',
      data: 'ls\r',
    })
    expect(parseClientMessage('{"type":"resize","cols":80,"rows":24}')).toEqual({
      type: 'resize',
      cols: 80,
      rows: 24,
    })
  })

  it('ignores what is not JSON or not a known message, without throwing', () => {
    expect(parseClientMessage('not json')).toBeUndefined()
    expect(parseClientMessage('{"type":"resize","cols":1,"rows":1}')).toBeUndefined()
    expect(parseClientMessage('null')).toBeUndefined()
  })
})
