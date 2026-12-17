import assert from 'node:assert/strict';
import test from 'node:test';
import { actorOutranks, managerChoices, newStaffForm, rolesTheActorMayGive, startForm, userCreate, userPatch } from '../lib/user-form.js';

const person = { id: 'u10', fullName: 'Asha Rao', managementRole: 'ASSISTANT_MANAGER', reportsToUserId: 'u1' };

test('roles the actor may give: Super Admin three, General Manager two, others none; nobody gets Super Admin', () => {
  assert.deepEqual(rolesTheActorMayGive('SUPER_ADMIN'), ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);
  assert.deepEqual(rolesTheActorMayGive('GENERAL_MANAGER'), ['ASSISTANT_MANAGER', 'MARKETING']);
  assert.deepEqual(rolesTheActorMayGive('ASSISTANT_MANAGER'), []);
  assert.deepEqual(rolesTheActorMayGive(null), []);
});

test('the actor must outrank the target, and the Super Admin is never changed', () => {
  assert.equal(actorOutranks('SUPER_ADMIN', 'GENERAL_MANAGER'), true);
  assert.equal(actorOutranks('GENERAL_MANAGER', 'MARKETING'), true);
  assert.equal(actorOutranks('GENERAL_MANAGER', 'GENERAL_MANAGER'), false);
  assert.equal(actorOutranks('SUPER_ADMIN', 'SUPER_ADMIN'), false);
  assert.equal(actorOutranks('MARKETING', 'MARKETING'), false);
  assert.equal(actorOutranks('SUPER_ADMIN', undefined), false);
});

test('the form starts from the saved person with an empty mobile box', () => {
  assert.deepEqual(startForm(person), { fullName: 'Asha Rao', mobile: '', role: 'ASSISTANT_MANAGER', reportsToUserId: 'u1' });
  assert.deepEqual(startForm(null), { fullName: '', mobile: '', role: '', reportsToUserId: '' });
});

test('an untouched form sends nothing; a changed one sends only what changed', () => {
  assert.deepEqual(userPatch(person, startForm(person)), { body: {}, problems: [] });
  const f = { ...startForm(person), fullName: '  Asha   Rao Sharma ', mobile: '+919876543210', role: 'MARKETING', reportsToUserId: '' };
  assert.deepEqual(userPatch(person, f), {
    body: { fullName: 'Asha Rao Sharma', mobile: '+919876543210', role: 'MARKETING', reportsToUserId: '' },
    problems: [],
  });
});

test('mistakes are named before anything is sent', () => {
  assert.deepEqual(userPatch(person, { ...startForm(person), fullName: 'A' }).problems, ['NAME_LENGTH']);
  assert.deepEqual(userPatch(person, { ...startForm(person), mobile: '12345' }).problems, ['NOT_AN_INDIAN_MOBILE']);
  assert.deepEqual(userPatch(person, { ...startForm(person), mobile: '98765 43210' }).problems, ['NOT_AN_INDIAN_MOBILE']);
  assert.deepEqual(userPatch(person, { ...startForm(person), fullName: 'x'.repeat(121) }).problems, ['NAME_LENGTH']);
});

test('who a person may report to follows the role, skips themselves and inactive staff', () => {
  const staff = [
    { id: 'u1', status: 'ACTIVE', managementRole: 'GENERAL_MANAGER' },
    { id: 'u2', status: 'ACTIVE', managementRole: 'ASSISTANT_MANAGER' },
    { id: 'u3', status: 'DEACTIVATED', managementRole: 'GENERAL_MANAGER' },
    { id: 'u10', status: 'ACTIVE', managementRole: 'ASSISTANT_MANAGER' },
  ];
  assert.deepEqual(
    managerChoices('ASSISTANT_MANAGER', staff, 'u10').map((s) => s.id),
    ['u1'],
  );
  assert.deepEqual(
    managerChoices('MARKETING', staff, 'u10').map((s) => s.id),
    ['u1', 'u2'],
  );
  assert.deepEqual(managerChoices('GENERAL_MANAGER', staff, 'u10'), []);
});

// ---- inviting a new staff member (D-0188) -------------------------------------------------------------------------------------
test('invite form: a good form becomes the request body, trimmed, with the report line only when chosen', () => {
  const form = {
    fullName: '  Asha   Verma ',
    email: ' asha@example.test ',
    emailAgain: 'Asha@Example.test',
    mobile: '+919876543210',
    role: 'MARKETING',
    reportsToUserId: '',
  };
  assert.deepEqual(userCreate(form, 'SUPER_ADMIN'), {
    body: { fullName: 'Asha Verma', email: 'asha@example.test', mobile: '+919876543210', role: 'MARKETING' },
    problems: [],
  });
  assert.equal(userCreate({ ...form, reportsToUserId: 'u7' }, 'GENERAL_MANAGER').body.reportsToUserId, 'u7');
  assert.deepEqual(Object.keys(newStaffForm()), ['fullName', 'email', 'emailAgain', 'mobile', 'role', 'reportsToUserId']);
  assert.equal(newStaffForm().role, '');
});

test('invite form: every problem is named, and a role the person may not give is one of them', () => {
  const found = (change, actor = 'SUPER_ADMIN') =>
    userCreate(
      {
        fullName: 'Asha Verma',
        email: 'asha@example.test',
        emailAgain: 'asha@example.test',
        mobile: '9876543210',
        role: 'MARKETING',
        ...change,
      },
      actor,
    ).problems;
  assert.deepEqual(found({}), []);
  assert.deepEqual(found({ fullName: 'A' }), ['NAME_LENGTH']);
  assert.deepEqual(found({ fullName: 'x'.repeat(121) }), ['NAME_LENGTH']);
  assert.deepEqual(found({ email: 'asha' }), ['EMAIL_NOT_VALID']);
  assert.deepEqual(found({ email: 'asha @example.test' }), ['EMAIL_NOT_VALID']);
  assert.deepEqual(found({ emailAgain: 'asha@example.tset' }), ['EMAIL_MISMATCH'], 'the address is typed twice');
  assert.deepEqual(found({ emailAgain: '' }), ['EMAIL_MISMATCH']);
  assert.deepEqual(found({ mobile: '98765' }), ['NOT_AN_INDIAN_MOBILE']);
  assert.deepEqual(found({ mobile: '' }), ['NOT_AN_INDIAN_MOBILE']);
  assert.deepEqual(found({ role: '' }), ['ROLE_NOT_VALID']);
  assert.deepEqual(found({ role: 'SUPER_ADMIN' }), ['ROLE_NOT_VALID'], 'nobody invites a second Super Admin');
  assert.deepEqual(found({ role: 'GENERAL_MANAGER' }, 'GENERAL_MANAGER'), ['ROLE_NOT_VALID'], 'a General Manager gives only lower roles');
  assert.deepEqual(found({ role: 'MARKETING' }, 'MARKETING'), ['ROLE_NOT_VALID'], 'a role with no right to invite gives nothing');
  assert.deepEqual(found({ fullName: '', email: '', emailAgain: '', mobile: '', role: '' }), [
    'NAME_LENGTH',
    'EMAIL_NOT_VALID',
    'NOT_AN_INDIAN_MOBILE',
    'ROLE_NOT_VALID',
  ]);
});
