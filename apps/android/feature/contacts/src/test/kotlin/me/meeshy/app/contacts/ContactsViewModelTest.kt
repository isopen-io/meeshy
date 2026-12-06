package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ContactsViewModelTest {

    @Test
    fun `the phone hub opens on the call journal`() {
        assertThat(ContactsViewModel().state.value.selectedTab).isEqualTo(ContactsTab.Calls)
    }

    @Test
    fun `the phone hub keeps only calls and keypad`() {
        assertThat(ContactsTab.entries).containsExactly(ContactsTab.Calls, ContactsTab.Keypad).inOrder()
    }

    @Test
    fun `selectTab updates selected tab`() {
        val vm = ContactsViewModel()

        vm.selectTab(ContactsTab.Keypad)

        assertThat(vm.state.value.selectedTab).isEqualTo(ContactsTab.Keypad)
    }
}
