/* Test-build background: open the harness page so Selenium can find
 * window.tri. Production builds have no background page. */
const openHarness = () => {
  void browser.tabs.create({ url: browser.runtime.getURL("test.html") })
}

browser.runtime.onInstalled.addListener(openHarness)
browser.runtime.onStartup.addListener(openHarness)
