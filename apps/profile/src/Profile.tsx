import { Security } from './Security';

function PersonalDetails() {
  return (
    <section>
      <h2>Personal details</h2>
      <p>Personal details are coming soon.</p>
    </section>
  );
}

function Settings() {
  return (
    <section>
      <h2>Settings</h2>
      <p>
        Manage <a href="/profile/privacy">security and signed-in devices</a>.
      </p>
    </section>
  );
}

function Notifications() {
  return (
    <section>
      <h2>Notifications</h2>
      <p>Notification preferences are coming soon.</p>
    </section>
  );
}

function Billing() {
  return (
    <section>
      <h2>Billing</h2>
      <p>Billing details are coming soon.</p>
    </section>
  );
}

function HelpSupport() {
  return (
    <section>
      <h2>Help & support</h2>
      <p>Support options are coming soon.</p>
    </section>
  );
}

const sections = {
  profile: PersonalDetails,
  settings: Settings,
  notifications: Notifications,
  billing: Billing,
  privacy: Security,
  'help-support': HelpSupport,
};

export function Profile({ section = 'profile' }: { section?: keyof typeof sections }) {
  const Section = sections[section];
  return <Section />;
}
