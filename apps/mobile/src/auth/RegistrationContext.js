import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { registrationBody } from './rules.js';

const EMPTY_PROFILE = Object.freeze({
  fullName: '',
  mobile: '',
  email: '',
  businessName: '',
  customerType: '',
  alternateMobile: '',
  gstin: '',
  password: '',
  passwordAgain: '',
});
const EMPTY_ADDRESS = Object.freeze({
  stateId: null,
  districtId: null,
  talukaId: null,
  villageCityId: null,
  pinCodeId: null,
  addressLine1: '',
  addressLine2: '',
  landmark: '',
});

const Ctx = createContext(null);

/**
 * The sign-up form as it is filled in over three steps. It lives only in memory: the password is never written to the phone,
 * and `clear()` empties everything as soon as the account is created or the person leaves sign-up.
 */
export function RegistrationProvider({ children, api }) {
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [address, setAddress] = useState(EMPTY_ADDRESS);
  const [registeredEmail, setRegisteredEmail] = useState('');

  const clear = useCallback(() => {
    setProfile(EMPTY_PROFILE);
    setAddress(EMPTY_ADDRESS);
  }, []);

  const submit = useCallback(
    async consent => {
      const body = registrationBody({ profile, address, consent });
      const res = await api.post('/auth/customer/register', body);
      if (res.ok) {
        setRegisteredEmail(body.email);
        clear();
      }
      return res;
    },
    [api, profile, address, clear],
  );

  const value = useMemo(
    () => ({ profile, setProfile, address, setAddress, registeredEmail, setRegisteredEmail, clear, submit }),
    [profile, address, registeredEmail, clear, submit],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRegistration() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useRegistration needs a RegistrationProvider');
  return v;
}
