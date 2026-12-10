import { ReactNode, Suspense } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import type { MenuProps } from 'antd';
import { Badge, ConfigProvider, Menu } from "antd";
import logo from '../../assets/images/logo.png';
import { useAuth } from "../../contexts/AuthContext";
import { MenuOutlined } from '@ant-design/icons'
import { useWindowSize } from "../../hooks/useWindowSize";
import { UserAvatar } from "../UserAvatar";
import { Loading } from "../Loading";
import { Role } from "../../types/types-file";
import useSettings from "../../hooks/useSettings";
import { useShiftPlanningContext } from "../../contexts/ShiftPlanningContext";
import { filterOpenPeriodsForUser } from "../../firebase/api/shiftPlanning";
import { useUnansweredFormCount } from "../../hooks/useUnansweredFormCount";

interface TenderMenuProps {
  children?: ReactNode;
}

type MenuItem = Required<MenuProps>['items'][number];

export const TenderMenu = ({ children }: TenderMenuProps) => {
  const { currentUser, loading, logout } = useAuth();
  const { settingsState } = useSettings();
  const { periodState } = useShiftPlanningContext();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isMobile } = useWindowSize();
  const getHelpLabel = settingsState.settings.getHelpTitle || "Get help";
  const isNewbie = currentUser?.roles?.includes(Role.NEWBIE) ?? false;
  const unansweredForms = useUnansweredFormCount(Boolean(currentUser));
  const hasAccessibleOpenPeriod = filterOpenPeriodsForUser(periodState.periods, isNewbie).length > 0;

  const items: MenuItem[] = [
    {
      label: 'My Shifts',
      key: 'members/profile',    
    },
    {
      label: 'All Shifts',
      key: 'tenders/allshifts',
    },
    {
      label: "Up For Grabs",
      key: 'tenders/upforgrabs',
    },
    {
      label: getHelpLabel,
      key: 'tenders/gethelp',
    },
    {
      label: unansweredForms ? (
        // forms-badge (index.css) keeps the menu's text colour, which Badge would override.
        <Badge count={unansweredForms} size="small" offset={[12, 10]} title={`${unansweredForms} form(s) to answer`} rootClassName="forms-badge">
          <span>Forms</span>
        </Badge>
      ) : 'Forms',
      key: 'tenders/forms',
    }
  ];

  if (hasAccessibleOpenPeriod) {
    items.push({
      label: "Shift Availability",
      key: 'members/availability',
    });
  }

  if (loading || !currentUser) {
    return <Loading />
  }

  if (
    currentUser?.isAdmin 
    || currentUser?.roles?.includes(Role.EVENT_MANAGER)
    || currentUser?.roles?.includes(Role.TENDER_MANAGER)
    || currentUser?.roles?.includes(Role.SHIFT_MANAGER)
    || currentUser?.roles?.includes(Role.BOARD)
    || currentUser?.roles?.includes(Role.DEVELOPER)
  ) {
    const adminItems = [];
    if (currentUser?.isAdmin || currentUser?.roles?.includes(Role.EVENT_MANAGER)) {
      adminItems.push({
        label: 'Manage Events',
        key: 'admin/events',
      });
    }
    if (currentUser?.isAdmin || currentUser?.roles?.includes(Role.SHIFT_MANAGER)) {
      adminItems.push({
        label: 'Manage Shifts',
        key: 'admin/shifts',
      });
    }
    if (currentUser?.isAdmin || currentUser?.roles?.includes(Role.TENDER_MANAGER) || currentUser?.roles?.includes(Role.BOARD)) {
      adminItems.push({
        label: 'Manage Users',
        key: 'admin/users',
      });
    }
    // Matches the Forms & Tickets route guard: board or developer, no admin bypass.
    if (currentUser?.roles?.includes(Role.BOARD) || currentUser?.roles?.includes(Role.DEVELOPER)) {
      adminItems.push({
        label: 'Forms & Tickets',
        key: 'admin/forms-tickets',
      });
    }
    if (currentUser?.isAdmin || currentUser?.roles?.includes(Role.BOARD)) {
      adminItems.push({
        label: 'Manage Internal Events',
        key: 'admin/internalEvents',
      });
      adminItems.push({
        label: 'Applications Review',
        key: 'admin/applications',
      });
    }
    if (currentUser?.roles?.includes(Role.BOARD)) {
      adminItems.push({
        label: 'Drink Submissions',
        key: 'forms/drinks/responses',
      });
    }
    if (currentUser?.isAdmin) {
      adminItems.push({
        label: 'IT Dashboard',
        key: 'admin/it',
      },
      {
        label: 'System Settings',
        key: 'admin/settings',
      },
      {
        label: "Board Management",
        key: "admin/board",
      });
    }
    items.push({ label: 'Admin', key: 'admin', children: adminItems });
  }

  const avatarMenuItems: MenuItem[] = [
    {
      key: 'avatar',
      label: (
        <div style={{ display: 'flex' }}>
          <UserAvatar user={currentUser} size={64} />
        </div>
      ),
      children: [
        {
          key: 'logout', 
          label: <strong onClick={() => {logout(); navigate('/')}}>Logout</strong> 
        }
      ]
    }
  ];

  const onClick: MenuProps['onClick'] = e => {
    navigate(`/${e.key}`);
  }

  // Sub-pages such as /tenders/forms/lending keep their parent entry highlighted. Submenu
  // headings (Admin) are skipped: they have children rather than a route of their own.
  const currentPage = items.find((item) => {
    const key = item?.key?.toString();
    if (!key || (item && 'children' in item)) return false;
    return pathname === `/${key}` || pathname.startsWith(`/${key}/`);
  });

  return (
    <div>
      <div style={{ backgroundColor: '#202020', display: "flex", alignItems: "center", justifyContent: "space-between", height: "128px" }}>
        <div>
          <a href="/" style={{ display: "inline-block" }}>
            <img src={logo} alt="Logo" style={{ height: 128 }} />
          </a>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16, padding: '0 16px' }}>
          <ConfigProvider
            theme={{
              components: {
                Menu: {
                  itemColor: 'white',
                  popupBg: '#2E2E2E',
                  itemBg: 'transparent',
                  horizontalItemSelectedColor: "transparent",
                },
              }
            }}
          >
            <Menu
              style={{ fontWeight: "bold", fontSize: 18, minWidth: 0, flex: "auto", maxWidth: 'calc(100vw - 324px)' }}
              onClick={onClick}
              items={items}
              disabledOverflow={!isMobile}
              overflowedIndicator={<MenuOutlined style={{ color: 'white', fontSize: '24px' }} />}
              selectedKeys={currentPage?.key ? [currentPage?.key as string] : []}
              mode="horizontal"
            />
            <Menu
              items={avatarMenuItems}
              mode="horizontal"
              style={{ height: '90px', display: 'flex', alignItems: 'center' }}
            />
          </ConfigProvider>
        </div>
      </div>
      {/* Own boundary so the menu stays visible while a lazy page chunk loads. */}
      <Suspense fallback={<Loading />}>{children || <Outlet />}</Suspense>
    </div>
  );
};
