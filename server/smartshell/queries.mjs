export const USER_CLUBS_QUERY = /* GraphQL */ `
  query UserClubs($login: String!, $password: String!) {
    userClubs(input: { login: $login, password: $password }) {
      id
    }
  }
`;

export const LOGIN_MUTATION = /* GraphQL */ `
  mutation Login($login: String!, $password: String!, $companyId: Int) {
    login(input: { login: $login, password: $password, company_id: $companyId }) {
      access_token
      token_type
      refresh_token
      expires_in
      __typename
    }
  }
`;

export const HOSTS_QUERY = /* GraphQL */ `
  query HostsOverview {
    hostsOverview {
      id
      group_id
      type_id
      type
      alias
      mac_addr
      ip_addr
      dns_name
      position
      coord_x
      coord_y
      in_service
      online
      shell_mode
      locked
      admin_called_at
    }
  }
`;

export const CLUB_QUERY = /* GraphQL */ `
  query Club($id: Int!) {
    myClub(id: $id) {
      id
      name
      address
      city
      deposit
      discount
      currency {
        id
        title
      }
      club_phone
      host_count
      available_host_count
    }
  }
`;

export const MY_CLUBS_QUERY = /* GraphQL */ `
  query MyClubs {
    myClubs {
      id
      name
      address
      city
      deposit
      discount
      currency {
        id
        title
      }
      club_phone
      host_count
      available_host_count
    }
  }
`;

export const CREATE_COMMAND_MUTATION = /* GraphQL */ `
  mutation CreateCommand($input: CreateCommandInput!) {
    createCommand(input: $input) {
      id
      action
      status
      param
    }
  }
`;

export const SET_SERVICE_MODE_MUTATION = /* GraphQL */ `
  mutation SetHostServiceMode($id: Int!, $value: Boolean!) {
    setHostServiceMode(id: $id, input: { value: $value }) {
      id
      position
      alias
      in_service
    }
  }
`;
