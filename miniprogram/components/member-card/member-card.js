// components/member-card/member-card.js
Component({
  properties: {
    member: {
      type: Object,
      value: {}
    },
    showMeta: {
      type: Boolean,
      value: false
    }
  },

  methods: {
    onTap() {
      const { id } = this.properties.member || {}
      this.triggerEvent('tap', { id })
    }
  }
})
