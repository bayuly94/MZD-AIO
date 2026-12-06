'use strict'

const fs = require('fs')
const { Readable } = require('stream')

/**
 * Sequential file-concatenation Readable stream (replacement for legacy `appender` package).
 */
class Appender extends Readable {
  constructor (sources) {
    super()
    this._files = (sources || []).filter((src) => fs.existsSync(src))
    this._index = 0
  }

  _read () {
    if (this._index >= this._files.length) {
      this.push(null)
      return
    }
    const file = this._files[this._index++]
    try {
      const content = fs.readFileSync(file)
      this.push(content)
    } catch (err) {
      this.destroy(err)
    }
  }
}

module.exports = Appender
