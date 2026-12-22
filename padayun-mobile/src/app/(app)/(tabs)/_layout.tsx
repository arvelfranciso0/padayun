import { TabList, TabSlot, TabTrigger, Tabs } from 'expo-router/ui';

import { FloatingTabBar, TabButton } from '@/components/pad/tab-bar';

/**
 * The four tab roots under a floating pill bar. Everything pushed from here —
 * topic detail, the plan, the create wizard, the modals — lives in the parent
 * stack, so it covers the bar instead of sitting under it.
 */
export default function TabsLayout() {
  return (
    <Tabs>
      <TabSlot />
      <TabList asChild>
        <FloatingTabBar>
          <TabTrigger name="index" href="/" asChild>
            <TabButton icon="home" label="Home" />
          </TabTrigger>
          <TabTrigger name="tonight" href="/tonight" asChild>
            <TabButton icon="moon" label="Tonight" />
          </TabTrigger>
          <TabTrigger name="calendar" href="/calendar" asChild>
            <TabButton icon="calendar" label="Calendar" />
          </TabTrigger>
          <TabTrigger name="topics" href="/topics" asChild>
            <TabButton icon="grid" label="Topics" />
          </TabTrigger>
        </FloatingTabBar>
      </TabList>
    </Tabs>
  );
}
